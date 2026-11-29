// LANGUE DE LA PAGE — anglais ou français. Chaque texte affiché s'écrit T('texte français', 'English text') : les deux
// versions côte à côte, sans table de clés. Choix : ?lang=en|fr (gardé), puis le dernier choix fait dans la page, puis
// `ui.language` du fichier de configuration du poste, puis la langue du navigateur. Le serveur reçoit la langue dans
// l'en-tête X-SD-Lang de chaque appel, pour ses propres messages.
const LANG_KEY = 'cc.lang';
let LANG = (() => {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'en' || q === 'fr') { localStorage.setItem(LANG_KEY, q); return q; }
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === 'en' || saved === 'fr') return saved;
  return /^fr\b/i.test(navigator.language || '') ? 'fr' : 'en';
})();
const T = (fr, en) => LANG === 'fr' ? fr : en;
/** Format des dates et des nombres affichés. */
const LOCALE = T('fr-FR', 'en-GB');
/** État git d'un fichier : le serveur l'écrit en français (calculé hors requête, mis en cache). */
const GIT_KIND_EN = { nouveau:'new', conflit:'conflict', supprimé:'deleted', renommé:'renamed', ajouté:'added', modifié:'modified' };
document.documentElement.lang = LANG;
{ const f = window.fetch.bind(window);
  window.fetch = (input, init = {}) => { const headers = new Headers(init.headers || {}); headers.set('X-SD-Lang', LANG); return f(input, { ...init, headers }); }; }
/** Langue du poste (ui.language), appliquée tant qu'aucun choix n'a été fait dans la page. */
function adoptPostLanguage(lang) {
  if ((lang === 'en' || lang === 'fr') && lang !== LANG && !localStorage.getItem(LANG_KEY)) { LANG = lang; location.reload(); }
}
/** Choix fait dans la page : gardé, puis la page se recharge dans cette langue. */
function setLanguage(lang) { localStorage.setItem(LANG_KEY, lang); location.reload(); }
/** Bascule de langue, dans l'en-tête de la vue d'ensemble. */
function langSwitch() {
  const b = document.createElement('button'); b.className = 'langsw';
  b.textContent = LANG === 'fr' ? '🌐 English' : '🌐 Français';
  b.title = LANG === 'fr' ? 'Afficher la page en anglais' : 'Show the page in French';
  b.onclick = () => setLanguage(LANG === 'fr' ? 'en' : 'fr');
  return b;
}

/** Hôte distant : '' en local. En application installée il n'y a pas de barre d'adresse, rien d'autre ne dit sur quel poste on est. */
function remoteHost(hostname) {
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) ? '' : hostname;
}
/** Titre de fenêtre précédé du nom court du poste distant — en tête, car le titre d'une application installée est coupé à la fin. */
function appTitle(text, hostname) {
  const h = remoteHost(hostname);
  return (h ? h.split('.')[0] + ' — ' : '') + text;
}

/** Textes fixes de index.html (écrits en français dans le fichier) : traduits au chargement. */
function applyStaticText() {
  const set = (id, attr, fr, en) => { const e = document.getElementById(id); if (e) { if (attr) e.setAttribute(attr, T(fr, en)); else e.textContent = T(fr, en); } };
  document.title = appTitle(T('Sessions Claude Code', 'Claude Code sessions'), location.hostname);
  const hb = document.getElementById('host');
  if (hb) { hb.hidden = !remoteHost(location.hostname); hb.textContent = '🖥 ' + location.host; hb.title = T('Poste distant : ', 'Remote machine: ') + location.origin; }
  document.querySelector('meta[name=description]')?.setAttribute('content', T("Tableau de bord des sessions Claude Code de ce poste : où elles en sont, ce qui t'attend, et la main sur chacune.", "Dashboard of this machine's Claude Code sessions: where each one stands, what is waiting for you, and control over all of them."));
  document.querySelector('.sidehead h1').textContent = T('Sessions Claude Code', 'Claude Code sessions');
  set('resizer', 'title', 'Glisser pour redimensionner · double-clic : largeur par défaut', 'Drag to resize · double-click: default width');
  set('q', 'placeholder', 'Rechercher…  ( / )', 'Search…  ( / )');
  set('q', 'title', 'Titre, prompt, numéro de PR, dossier, identifiant — et des filtres : tag:, domaine:, outil:, fonction:, etat:… proposés en tapant', 'Title, prompt, PR number, folder, id — and filters: tag:, domaine:, outil:, fonction:, state:… suggested as you type');
  set('favonly', 'title', "N'afficher que les favoris", 'Show favourites only');
  set('sortbtn', 'title', 'Ordre dans chaque groupe : dernière activité ou date de création', 'Order within each group: last activity or creation date');
  set('bell', 'title', 'Notifications récentes', 'Recent notifications');
  set('chatsbtn', 'title', "Conversations Teams : tous tes chats actifs, ceux où c'est à toi de répondre, ceux à voir  ( m )", 'Teams conversations: all your active chats, the ones waiting for your reply, the ones to look at  ( m )');
  set('hostsbtn', 'title', 'Postes : ce poste et tes autres postes d’un coup d’œil — sessions, quota, état, version  ( o )', 'Machines: this machine and your other ones at a glance — sessions, quota, state, version  ( o )');
  set('wtbtn', 'title', 'Worktrees du poste : ce qui est en cours, ce qui est livré et peut être supprimé  ( w )', 'Worktrees on this machine: what is in progress, what is delivered and can be removed  ( w )');
  set('deploybtn', 'title', 'Déploiements : ce que la production porte, ce qui attend d’y partir, ce qui vient d’y arriver  ( y )', 'Deployments: what production runs, what awaits deployment, what just arrived  ( y )');
  set('launchbtn', 'title', 'Demandes du lanceur : ce qui t’attend, ce qu’il travaille, ce que tu as répondu ; puis son état et ses runs  ( l )', 'Launcher requests: what waits for you, what it works on, what you answered; then its status and runs  ( l )');
  set('mosbtn', 'title', 'Mosaïque : tout ce qui t’attend, en tuiles — à poser sur un autre écran  ( g )', 'Mosaic: everything waiting for you, as tiles — put it on another screen  ( g )');
  set('boardbtn', 'title', 'Tableau par projet : à cadrer → en cours → en recette → à merger → livré  ( t )', 'Board by project: to scope → in progress → in review → to merge → shipped  ( t )');
  set('bcbtn', 'title', 'Écrire le même message à plusieurs sessions', 'Send the same message to several sessions');
  set('newbtn', 'title', 'Lancer une nouvelle session  ( + )', 'Start a new session  ( + )');
  set('cfgbtn', 'title', 'Configuration du poste (config.json)', 'Configuration of this machine (config.json)');
  set('dispbtn', 'title', 'Affichage : taille du texte, thème, densité (ce navigateur)', 'Display: text size, theme, density (this browser)');
  set('morebtn', 'title', 'Autres écrans et réglages', 'Other screens and settings');
  set('lb-wtbtn', '', 'Worktrees du poste', 'Worktrees on this machine'); set('lb-hostsbtn', '', 'Postes', 'Machines');
  set('lb-palbtn', '', 'Aller à…', 'Go to…'); set('palbtn', 'title', 'Sauter à une session, une PR, un worktree ou un écran  ( Ctrl+K )', 'Jump to a session, a PR, a worktree or a screen  ( Ctrl+K )');
  set('lb-deploybtn', '', 'Déploiements', 'Deployments'); set('lb-bcbtn', '', 'Message à plusieurs sessions', 'Message to several sessions');
  set('lb-dispbtn', '', 'Affichage', 'Display'); set('lb-cfgbtn', '', 'Configuration du poste', 'Configuration of this machine');
  set('cfgcheck', '', 'Vérifier', 'Check'); set('cfgsave', '', 'Enregistrer', 'Save'); set('cfgclose', '', 'Fermer', 'Close');
  set('cfgtitle', '', 'Configuration du poste', 'Configuration of this machine');
  set('mfind', 'title', 'Afficher les passages trouvés dans les conversations', 'Show the matches found in conversations');
  set('mfind', null, 'Passages trouvés dans les conversations →', 'Matches found in conversations →');
  set('mback', 'title', 'Revenir à la liste des sessions  ( Échap )', 'Back to the session list  ( Esc )');
  set('mback', null, '← Sessions', '← Sessions');
}
applyStaticText();
// Bascule de langue, dans le menu « ⋯ » : 🌐 + la langue VERS laquelle on bascule, écrite dans cette langue.
{ const b = document.getElementById('langtop');
  if (b) { b.querySelector('.lb').textContent = LANG === 'fr' ? 'English' : 'Français'; b.title = LANG === 'fr' ? 'Afficher la page en anglais (English)' : 'Show the page in French (Français)'; b.onclick = () => setLanguage(LANG === 'fr' ? 'en' : 'fr'); } }

// AFFICHAGE (bouton Aa) : réglages propres à CE navigateur, gardés dans localStorage comme le tri ou la langue.
// Taille globale = zoom de la page ; texte secondaire = --subk (toute taille de 12,5px ou moins dans app.css) ;
// thème = data-theme (absent : celui du système) ; densité = data-density (absent : normale) ; son = un signal
// quand une session attend une réponse ou finit un long tour (soundDue, plus bas).
const DISPLAY_KEY = 'sd.display';
const DISPLAY_STEPS = { size:[0.9, 1, 1.1, 1.25], sub:[1, 1.1, 1.2], theme:['auto', 'light', 'dark'], density:['compact', 'normal', 'roomy'], sound:['off', 'on'] };
const DISPLAY_DEFAULT = { size:1, sub:1, theme:'auto', density:'normal', sound:'off' };
// Ramène ce qui est lu (texte JSON, objet, rien, n'importe quoi) à un réglage valide : toute valeur inconnue prend
// sa valeur par défaut, une clé de trop est ignorée.
function displayPrefs(raw) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { o = null; } }
  const p = { ...DISPLAY_DEFAULT };
  if (o && typeof o === 'object') for (const k of Object.keys(DISPLAY_DEFAULT)) if (DISPLAY_STEPS[k].includes(o[k])) p[k] = o[k];
  return p;
}
let display = displayPrefs((() => { try { return localStorage.getItem(DISPLAY_KEY); } catch { return null; } })());
function applyDisplay() {
  const r = document.documentElement;
  r.style.zoom = display.size === 1 ? '' : String(display.size);
  if (display.size === 1) r.style.removeProperty('--zoom'); else r.style.setProperty('--zoom', String(display.size));   // app.css divise les vh par --zoom
  if (display.sub === 1) r.style.removeProperty('--subk'); else r.style.setProperty('--subk', String(display.sub));
  if (display.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = display.theme;
  if (display.density === 'normal') delete r.dataset.density; else r.dataset.density = display.density;
  // Barre du navigateur (mobile, appli installée) : couleur de la colonne du thème choisi ; « auto » rend celles d'index.html.
  const side = display.theme === 'auto' ? '' : getComputedStyle(r).getPropertyValue('--side').trim();
  for (const m of document.querySelectorAll('meta[name=theme-color]')) { m.dataset.auto ??= m.content; m.content = side || m.dataset.auto; }
}
applyDisplay();
// Pixels d'écran (clientX, getBoundingClientRect) → pixels CSS : sous zoom, un « 100px » posé par la page en couvre 125 à 1,25.
const zpx = v => v / display.size;
function setDisplay(next) {
  const was = display.sound;
  display = displayPrefs(next);
  if (display.sound === 'on' && was !== 'on') { soundHeard(Date.now() - skew); playSound('done'); }   // le clic qui allume fait entendre le signal
  try { if (JSON.stringify(display) === JSON.stringify(DISPLAY_DEFAULT)) localStorage.removeItem(DISPLAY_KEY); else localStorage.setItem(DISPLAY_KEY, JSON.stringify(display)); } catch {}
  applyDisplay(); renderDisplayPanel();
}
function renderDisplayPanel() {
  const box = document.getElementById('disp'); if (!box) return;
  const pct = v => Math.round(v * 100) + ' %';
  const rows = [
    ['size', T('Taille du texte', 'Text size'), T('Toute la page, proportions gardées', 'The whole page, proportions kept'), pct],
    ['sub', T('Texte secondaire', 'Secondary text'), T('Le petit texte gris : descriptions des options, notes, âges, sous-titres', 'The small grey text: option descriptions, notes, ages, subtitles'), pct],
    ['theme', T('Thème', 'Theme'), T('« système » suit le réglage clair/sombre de l’ordinateur', '"system" follows the computer’s light/dark setting'), v => ({ auto:T('système', 'system'), light:T('clair', 'light'), dark:T('sombre', 'dark') })[v]],
    ['density', T('Densité', 'Density'), T('Espacement des lignes, cartes et boutons', 'Spacing of rows, cards and buttons'), v => ({ compact:T('compacte', 'compact'), normal:T('normale', 'normal'), roomy:T('aérée', 'roomy') })[v]],
    ['sound', T('Son', 'Sound'), T('Un signal quand une session attend une réponse (deux notes qui descendent) ou finit un long tour (deux notes qui montent), aux mêmes moments que la notification. Le navigateur ne joue rien tant que tu n’as pas cliqué dans la page depuis son ouverture.', 'A signal when a session waits for an answer (two falling notes) or ends a long turn (two rising notes), at the same moments as the notification. The browser plays nothing until you have clicked in the page since it was opened.'), v => ({ off:T('coupé', 'off'), on:T('activé', 'on') })[v]] ];
  const head = el('div', 'dh', T('Affichage', 'Display')); head.append(el('span', null, T('ce navigateur seulement', 'this browser only')));
  box.replaceChildren(head);
  for (const [k, label, help, fmt] of rows) {
    const r = el('div', 'dr'); r.title = help;
    const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', label);
    for (const v of DISPLAY_STEPS[k]) {
      const b = el('button', display[k] === v ? 'on' : null, fmt(v)); b.type = 'button'; b.setAttribute('aria-pressed', String(display[k] === v));
      b.onclick = () => setDisplay({ ...display, [k]: v }); seg.append(b);
    }
    r.append(el('span', 'dl', label), seg); box.append(r);
  }
  const reset = el('button', 'dreset', T('Réglages par défaut', 'Defaults')); reset.type = 'button'; reset.onclick = () => setDisplay(DISPLAY_DEFAULT);
  box.append(reset);
}
// SON : le signal à jouer pour les notifications arrivées depuis `heard` — 'waiting' (une session attend une réponse)
// passe devant 'done' (un long tour est fini) ; les autres notifications (lancement automatique, déploiement…) n'en
// ont pas. Une notification de plus de SOUND_FRESH_MS ne sonne plus : ouvrir la page ne rejoue pas la matinée.
// `upTo` : l'heure de la plus récente, à retenir comme entendue. Pure.
const SOUND_FRESH_MS = 60000;
function soundDue(notifs, heard, now) {
  let kind = null, upTo = heard;
  for (const n of Array.isArray(notifs) ? notifs : []) {
    const at = Number(n && n.at) || 0;
    if (at <= heard) continue;
    if (at > upTo) upTo = at;
    if (now - at > SOUND_FRESH_MS || (n.kind !== 'waiting' && n.kind !== 'done')) continue;
    if (n.kind === 'waiting' || !kind) kind = n.kind;
  }
  return { kind, upTo };
}
// Heure de la dernière notification entendue, partagée entre les fenêtres de ce navigateur (page et mosaïque sur
// deux écrans : une seule sonne). Avec un argument : la retient.
function soundHeard(at) {
  try { if (at === undefined) return Number(localStorage.getItem('sd.soundHeard')) || 0; localStorage.setItem('sd.soundHeard', String(Math.trunc(at))); } catch {}
  return at || 0;
}
let soundCtx = null;
// Deux notes brèves, synthétisées (aucun fichier) : montantes pour 'done', descendantes pour 'waiting'. Sans geste
// dans la page depuis son ouverture, le navigateur garde le contexte audio suspendu : rien ne sonne, rien ne casse.
function playSound(kind) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    soundCtx = soundCtx || new AC();
    if (soundCtx.state === 'suspended') soundCtx.resume().catch(() => {});
    const t0 = soundCtx.currentTime + 0.02;
    (kind === 'waiting' ? [784, 587] : [587, 784]).forEach((hz, i) => {
      const o = soundCtx.createOscillator(), g = soundCtx.createGain(), t = t0 + i * 0.17;
      o.type = 'sine'; o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g); g.connect(soundCtx.destination); o.start(t); o.stop(t + 0.32);
    });
  } catch {}
}
// À chaque état reçu. Son coupé : l'heure entendue avance quand même, pour qu'allumer le son ne rejoue rien.
function soundTick() {
  const due = soundDue(data && data.notifs, soundHeard(), data && data.now || 0);
  if (due.upTo > soundHeard()) soundHeard(due.upTo); else return;
  if (due.kind && display.sound === 'on') playSound(due.kind);
}
{ const btn = document.getElementById('dispbtn'), box = document.getElementById('disp');
  const show = on => { box.hidden = !on; btn.setAttribute('aria-expanded', String(on)); if (on) renderDisplayPanel(); };
  if (btn && box) {
    btn.onclick = e => { e.stopPropagation(); show(box.hidden); };
    // composedPath, pas closest : un clic dans le panneau le redessine, et sa cible n'y est plus quand ce gestionnaire passe.
    document.addEventListener('click', e => { if (!box.hidden && !e.composedPath().some(n => n === box || n === btn)) show(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) { e.stopImmediatePropagation(); show(false); btn.focus(); } });
    // Un autre onglet a changé les réglages : les reprendre ici aussi.
    addEventListener('storage', e => { if (e.key === DISPLAY_KEY) { display = displayPrefs(e.newValue); applyDisplay(); if (!box.hidden) renderDisplayPanel(); } });
  } }

// Menu « ⋯ » de la barre d'outils : ouvert au clic, fermé par un clic ailleurs, par Échap, et dès qu'une de ses lignes
// est choisie (en capture : certaines lignes arrêtent la propagation de leur clic).
{ const btn = document.getElementById('morebtn'), box = document.getElementById('more'), disp = document.getElementById('disp');
  const show = on => { box.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
  if (btn && box) {
    btn.onclick = e => { e.stopPropagation(); if (disp && !disp.hidden) { disp.hidden = true; document.getElementById('dispbtn')?.setAttribute('aria-expanded', 'false'); } show(box.hidden); };
    box.addEventListener('click', e => { if (e.target.closest('button')) show(false); }, true);
    document.addEventListener('click', e => { if (!box.hidden && !e.composedPath().some(n => n === box || n === btn)) show(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) { e.stopImmediatePropagation(); show(false); btn.focus(); } });
  } }

const LABEL = { waiting:T('bloquée sur une question', 'waiting on a question'), ask:T('attend ta décision', 'waiting for your decision'), done:T('terminé, à relire', 'done, to review'), busy:T('travaille', 'working'), shell:T('attend sa commande en arrière-plan', 'waiting on a background command'), idle:T('inactive', 'idle'), auto:T('automate sans terminal (claude -p)', 'automation without a terminal (claude -p)'), teams:T('attend un retour Teams', 'waiting for a Teams reply'), closed:T('fermée', 'closed') };
const GROUPS = [
  { key:'todo',   title:T('À traiter', 'To handle'),  states:['waiting','ask','done'], asc:true },
  { key:'work',   title:T('Au travail', 'Working'), states:['busy','shell'] },
  // Sessions dont le tour est fini (ou fermées) et qui attendent la réponse d'un collègue sur Teams : rien à faire tant
  // qu'il n'a pas répondu (le veilleur injecte la réponse et la session repart seule). Voir teamsHeld.
  { key:'teams',  title:T('⏳ Attente Teams', '⏳ Waiting on Teams'), states:['teams'] },
  { key:'idle',   title:T('Inactives', 'Idle'),  states:['idle'] },
  // Runs du lanceur du jour (+ en cours) et autres claude -p lancés par un script : suivis ici, pas pilotables d'ici.
  // Replié, le groupe garde visibles les runs en cours, en échec et ceux qui attendent l'utilisateur.
  { key:'auto',   title:T('🤖 Lanceur', '🤖 Launcher'), states:['auto'] },
  { key:'closed', title:T('Fermées, reprenables', 'Closed, reopenable'), states:['closed'] } ];
let data = null, closedData = { days:0, closed:[] }, flat = [], notice = null, lastScreen = null, detailKey = null;
let favs = new Set(), favOnly = localStorage.getItem('cc.favonly') === '1';
// Ordre dans chaque groupe : 'activity' (dernier changement d'état, par défaut) ou 'created' (création de la session, la plus
// récente d'abord). createdAt vient du serveur (1er horodatage du transcript) ; un run du lanceur n'en a pas : son début.
let sortMode = localStorage.getItem('cc.sort') === 'created' ? 'created' : 'activity';
const createdOf = it => it.createdAt || it.startedAt || it.at || it.since || 0;
let selected = new URLSearchParams(location.search).get('sel') || sessionStorage.getItem('cc.sel');   // ?sel=<sessionId> : lien direct
let collapsed = new Set(JSON.parse(localStorage.getItem('cc.collapsed') || '["closed"]'));
if (!localStorage.getItem('cc.autoGroup')) { collapsed.add('auto'); localStorage.setItem('cc.autoGroup', '1'); localStorage.setItem('cc.collapsed', JSON.stringify([...collapsed])); }   // replié par défaut
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
// Boîte de confirmation de la page, à la place de confirm() du navigateur (qui affiche l'adresse du serveur en titre,
// ignore le thème et coupe le texte). Le premier paragraphe est la question, en gras ; la suite, l'explication.
// Promesse : true sur le bouton d'action ou Entrée, false sur Annuler, Échap ou un clic hors de la boîte.
function ask(text, ok, danger = false) {
  return new Promise(resolve => {
    const d = el('dialog', 'askdlg'), [head, ...rest] = String(text).split('\n\n');
    d.append(el('div', 'askq', head));
    if (rest.length) d.append(el('div', 'askbody', rest.join('\n\n')));
    const no = el('button', '', T('Annuler', 'Cancel')), yes = el('button', danger ? 'primary danger' : 'primary', ok || T('Confirmer', 'Confirm'));
    const btns = el('div', 'askbtns'); btns.append(no, yes); d.append(btns);
    let done = false;
    const end = v => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v); };
    no.onclick = () => end(false); yes.onclick = () => end(true);
    d.addEventListener('cancel', e => { e.preventDefault(); end(false); });
    d.addEventListener('close', () => end(false));
    d.addEventListener('click', e => { if (e.target === d) end(false); });   // clic sur le fond (hors du contenu)
    d.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && document.activeElement !== no) { e.preventDefault(); end(true); } });
    document.body.append(d); d.showModal(); yes.focus();
  });
}
const ago = ms => { const s = Math.max(0, Math.round(ms/1000)); if (s < 60) return s + ' s'; const m = Math.floor(s/60); if (m < 60) return m + ' min'; const h = Math.floor(m/60); return h < 48 ? h + ' h ' + String(m%60).padStart(2,'0') : Math.floor(h/24) + T(' j', ' d'); };
// « Au travail » comme dans le terminal Claude Code : « ✻ Pondering… (1m 5s · ↓ 1.2k tokens) ». Le verbe et les tokens
// viennent de l'écran de la session (état : spin) ; le chrono avance seul, à la seconde (minuteur en bas du fichier).
const spinDur = ms => { const s = Math.max(0, Math.floor(ms/1000)); if (s < 60) return s + 's'; const m = Math.floor(s/60); return m < 60 ? m + 'm ' + (s%60) + 's' : Math.floor(m/60) + 'h ' + (m%60) + 'm'; };
let skew = 0;   // horloge de la page - horloge du serveur (data.now)
const spinPhase = () => document.documentElement.style.setProperty('--sd-ph', -Math.round(performance.now() % 12000) + 'ms');
const spinVerb = it => el('span', 'spinv', (it.spin && it.spin.verb || T('Travaille', 'Working')) + '…');
const spinMeta = m => '(' + spinDur(Date.now() - skew - Number(m.dataset.since)) + (m.dataset.tk ? ' · ' + m.dataset.tk + ' tokens' : '') + ')';
function spinLabel(it) {
  const m = el('span', 'spinm'); m.dataset.since = it.since; m.dataset.tk = it.spin && it.spin.tokens || ''; m.textContent = spinMeta(m);
  const f = document.createDocumentFragment(); f.append(spinVerb(it), ' ', m); return f;
}
const ktok = n => n == null ? '' : n < 1000 ? String(n) : Math.round(n / 1000) + ' k';
// ── CONTEXTE D'UNE SESSION : jauge à seuils ABSOLUS (ui.context, en tokens), pas en % de la fenêtre — sa taille (200k
// ou 1M) n'est écrite dans aucun fichier lu par le serveur, et le modèle perd le fil avec la taille absolue. Orange dès
// `warn`, rouge dès `alert` : la page propose alors de passer la main à une session neuve (handoff.ts).
// ctxLevel, handoffOf et handoffHeir sont PURES (testées).
const CTX_DEFAULT = { warn: 150000, alert: 300000 };
function ctxLevel(tokens, lv) {
  const c = lv && lv.warn && lv.alert ? lv : CTX_DEFAULT, t = Number(tokens) || 0;
  return t >= c.alert ? 'alert' : t >= c.warn ? 'warn' : 'ok';
}
const ctxLevels = () => (ui().context && ui().context.alert ? ui().context : CTX_DEFAULT);
// La barre se remplit jusqu'au seuil rouge (pleine au-delà) ; compact : le nombre seul, coloré (liste).
function ctxGauge(tokens, compact) {
  const lv = ctxLevels(), level = ctxLevel(tokens, lv), g = el('span', 'ctx ' + level);
  if (!compact) { const b = el('span', 'cbar'), f = el('i'); f.style.width = Math.min(100, Math.round(tokens / lv.alert * 100)) + '%'; b.append(f); g.append(b); }
  g.append(ktok(tokens) + (level === 'alert' ? ' ⚠' : ''));
  g.title = T('Contexte : ' + tokens.toLocaleString(LOCALE) + ' tokens (dernier appel au modèle : entrée + cache lu + cache écrit).\nOrange dès ' + ktok(lv.warn) + ', rouge dès ' + ktok(lv.alert) + ' (ui.context). Plus il grossit, plus le modèle oublie les consignes anciennes et plus chaque tour coûte : au rouge, passe la main à une session neuve.',
    'Context: ' + tokens.toLocaleString('en-GB') + ' tokens (last model call: input + cache read + cache written).\nOrange from ' + ktok(lv.warn) + ', red from ' + ktok(lv.alert) + ' (ui.context). The larger it grows, the more the model forgets earlier instructions and the more each turn costs: at red, hand over to a fresh session.');
  return g;
}
// Passations d'une session (data.handoffs, handoff.ts) : la dernière partie d'elle, celle qui l'a ouverte, sa case « auto ».
function handoffOf(sid, h) {
  if (!sid || !h) return { out: null, in: null, auto: false };
  const jobs = Array.isArray(h.jobs) ? h.jobs : [];
  const out = jobs.filter(j => j.from === sid).sort((a, b) => b.at - a.at)[0] || null;
  return { out, in: jobs.find(j => j.to === sid) || null, auto: Array.isArray(h.auto) && h.auto.includes(sid) };
}
// La session qui continue `sid` après ses passations abouties (A → B → C rend C) ; null si elle n'a pas passé la main.
// Une passation compte dès que la session neuve est apparue (fermeture en cours, ou faite). PURE (testée).
function handoffHeir(sid, h) {
  const jobs = h && Array.isArray(h.jobs) ? h.jobs : [];
  let cur = sid, heir = null;
  for (let i = 0; cur && i < 20; i++) {
    const j = jobs.filter(x => x.from === cur && (x.stage === 'done' || x.stage === 'closing')).sort((a, b) => b.at - a.at)[0];
    if (!j || !j.to || j.to === sid) break;
    heir = cur = j.to;
  }
  return heir;
}
// Transferts d'équipe d'une session (data.team, team.ts) : le dernier parti d'elle, et celui dont elle est née.
function teamOf(sid, team) {
  if (!sid || !team) return { out: null, in: null };
  const out = (Array.isArray(team.out) ? team.out : []).filter(j => j.from === sid).sort((a, b) => b.at - a.at)[0] || null;
  return { out, in: (Array.isArray(team.inbox) ? team.inbox : []).find(i => i.session === sid) || null };
}
// Transferts reçus pas encore traités, du plus ancien au plus récent.
function teamPending(team) {
  return (team && Array.isArray(team.inbox) ? team.inbox : []).filter(i => i.state === 'new').sort((a, b) => a.receivedAt - b.receivedAt);
}
// Où en est le travail transféré, en une ligne : dépôt (sa fin), branche, commit court ; '' si rien n'est connu.
function teamWhere(i) {
  const repo = String(i.repo || '').replace(/\.git$/, '').split(/[/:]/).filter(Boolean).slice(-2).join('/');
  return [repo, i.branch, i.commit ? String(i.commit).slice(0, 8) : ''].filter(Boolean).join(' · ');
}
// Conversation jointe à un transfert reçu : 'none' (pas jointe), 'pending' (annoncée, pas encore arrivée), 'ready'.
function teamHistory(i) {
  return i && i.historyBytes > 0 ? 'ready' : i && i.history && i.state === 'new' ? 'pending' : 'none';
}
// « claude-opus-5-5 » → « Opus 5.5 », « claude-fable-5-2[1m] » → « Fable 5.2 1M » ; un id inconnu s'affiche tel quel.
const modelName = m => { if (!m) return ''; const x = /^claude-([a-z]+)-(\d{1,2})-(\d{1,2})(?!\d)/.exec(m); return x ? x[1][0].toUpperCase() + x[1].slice(1) + ' ' + x[2] + '.' + x[3] + (m.includes('[1m]') ? ' 1M' : '') : m.replace(/^claude-/, ''); };
// Réglages d'affichage du poste (data.ui : préfixe de chemin à ne pas répéter, adresses des PR et des tickets).
const ui = () => (data && data.ui) || {};
// Coût relatif du modèle (data.ui.models : table de config.json, ou table publique par défaut) — la première entrée
// dont `match` figure dans l'identifiant. Repère : l'entrée à 1 (Opus par défaut).
const modelCost = m => { if (!m) return null; const id = m.toLowerCase(); return (ui().models || []).find(e => id.includes(e.match)) || null; };
const costRef = () => ((ui().models || []).find(e => e.cost === 1) || { label: T('la référence', 'the reference') }).label;
// Seuils du quota (ui.quota du poste, 75 / 90 % par défaut) : orange à `warn`, rouge à `alert`.
// ───── Versions publiées par le lanceur : la sienne, et celle de chaque composant en production ─────
// Un retard ne se signale (orange) qu'après VERS_LATE : avant, un commit « en attente » est un déploiement en cours.
// Un relevé plus vieux que VERS_STALE le dit, au lieu de passer pour l'état du moment.
const VERS_LATE = 30 * 60000, VERS_STALE = 20 * 60000;
function versionsView(V, now) {
  if (!V) return null;
  const isLate = x => x.pending > 0 && x.pendingSince != null && now - x.pendingSince > VERS_LATE;
  const wait = x => T(x.pending + ' commit' + (x.pending > 1 ? 's' : '') + ' en attente', x.pending + ' pending commit' + (x.pending > 1 ? 's' : '')) + (x.pendingSince != null ? T(' depuis ', ' for ') + ago(now - x.pendingSince) : '');
  const old = at => at == null ? T(' · jamais relevé', ' · never read') : now - at > VERS_STALE ? T(' · relevé il y a ', ' · read ') + ago(now - at) + T('', ' ago') : '';
  const out = { launcher: null, prod: null };
  const l = V.launcher;
  if (l) out.launcher = { big: l.number != null ? T('n° ', 'no. ') + l.number : (l.sha || '?'), level: isLate(l) ? 'ask' : 'idle',
    sub: T('version du lanceur', 'launcher version') + (l.number != null && l.sha ? ' · ' + l.sha : '') + (l.pending > 0 ? ' · ' + wait(l) : '') + old(V.at) };
  const p = V.prod;
  if (p) {
    const lines = p.components.map(c => ({ name: c.name, sha: c.sha || '?', level: isLate(c) ? 'ask' : 'idle',
      text: !c.rolledOut ? T('déploiement en cours', 'rollout in progress') : c.pending == null ? T('écart avec la branche principale inconnu', 'gap with the main branch unknown') : c.pending === 0 ? T('à jour', 'up to date') : wait(c) }));
    const lateN = p.components.filter(isLate).length, moving = p.components.some(c => !c.rolledOut || c.pending > 0), unknown = p.components.some(c => c.pending == null);
    const shas = [...new Set(p.components.map(c => c.sha).filter(Boolean))];
    out.prod = { lines, level: lateN ? 'ask' : 'idle',
      big: !lines.length ? '?' : lateN ? lateN + T(' en retard', ' late') : moving ? T('déploiement', 'rolling out') : unknown ? '?' : T('à jour', 'up to date'),
      sub: (p.label || 'production') + (p.label ? T(' en prod', ' in production') : '') + (shas.length === 1 ? ' · ' + shas[0] : shas.length ? ' · ' + shas.length + ' versions' : '') + (p.error ? T(' · lecture en échec', ' · read failed') : '') + old(p.at) };
  }
  return out;
}

const qLevel = (pct, low) => { const q = ui().quota || { warn: 75, alert: 90 }; return pct >= q.alert ? 'waiting' : pct >= q.warn ? 'ask' : low; };
const costFactor = c => '×' + c.toLocaleString(LOCALE, { maximumFractionDigits: c < 0.1 ? 3 : 2 });
/** Pastille du modèle, colorée par coût : orange plein = plus cher que la référence, discrète = référence, verte = moins
 *  cher, pointillée = inconnu de la table. `compact` (liste) : nom + multiplicateur seuls ; sinon « vs <référence> ». */
function modelBadge(m, compact, extra) {
  const c = modelCost(m), lvl = !c ? 'unk' : c.cost >= 1.2 ? 'hi' : c.cost > 0.85 ? 'std' : 'lo', ref = costRef();
  const b = el('span', 'mdl ' + lvl);
  const f = c && c.cost !== 1 ? costFactor(c.cost) : '';
  b.textContent = (lvl === 'hi' ? '💰 ' : '') + modelName(m) + (f ? (compact ? ' ' + f : ' · ' + f + ' vs ' + ref) : '');
  b.title = m + '\n' + (!c ? T('Coût inconnu : ajouter une entrée « ui.models » dans config.json.', 'Unknown cost: add a "ui.models" entry in config.json.')
    : (c.cost === 1 ? T('Modèle de référence pour les coûts', 'Reference model for costs')
      : T((c.cost > 1 ? 'Coûte ' : 'Coûte seulement ') + f + ' par rapport à ' + ref, 'Costs ' + f + ' compared with ' + ref)
        + '\n' + T('Sur un abonnement : épuise le quota ' + f + (c.cost > 1 ? ' plus vite' : ''), 'On a subscription: uses up the quota ' + f + (c.cost > 1 ? ' faster' : '')))
      + (c.note ? '\n' + T('Tarif API (entrée / sortie, par million de tokens) : ', 'API price (input / output, per million tokens): ') + c.note : '')
      + '\n' + T('Table : « ui.models » de config.json', 'Table: "ui.models" in config.json'))
    + (extra ? '\n' + extra : '');
  return b;
}
// config.json illisible : tous les modules sont éteints — le dire en tête de la liste, avec la cause.
// État du fichier de configuration, en tête de la liste : illisible (tout est éteint au démarrage, ou les réglages
// d'avant sont gardés s'il l'est devenu en cours de route), modifié d'une façon qui attend un redémarrage, réglages ignorés.
function cfgErr(msg, warnings, kept, restart) {
  const e = $('cfgerr'); if (!e) return;
  const w = Array.isArray(warnings) ? warnings.filter(x => typeof x === 'string') : [];
  const r = Array.isArray(restart) ? restart.filter(x => typeof x === 'string') : [];
  const key = [msg || '', kept ? 1 : 0, r.join(','), w.join('\n')].join('\n'); if (e.dataset.k === key) return; e.dataset.k = key;
  e.hidden = !msg && !w.length && !r.length; e.classList.toggle('warn', !msg); e.textContent = '';
  const line = (t) => { const d = document.createElement('div'); d.textContent = t; e.appendChild(d); };
  if (msg && kept) line(T('⚠ Fichier de configuration illisible : les réglages d’avant restent en service. Corriger le fichier, il est relu tout seul. — ', '⚠ Configuration file unreadable: the previous settings stay in effect. Fix the file; it is read again on its own. — ') + msg);
  else if (msg) { line(T('⚠ Fichier de configuration illisible : tout est éteint (lanceur, Teams, quota, tags). Corriger puis redémarrer le serveur. — ', '⚠ Configuration file unreadable: everything is off (launcher, Teams, quota, tags). Fix it, then restart the server. — ') + msg); return; }
  if (r.length) line(T('↻ config.json modifié : redémarrer le serveur pour appliquer ', '↻ config.json changed: restart the server to apply ') + r.join(', '));
  if (!w.length) return;
  const d = document.createElement('details'), sm = document.createElement('summary'), ul = document.createElement('ul');
  sm.textContent = w.length === 1 ? T('⚠ config.json : 1 réglage ignoré', '⚠ config.json: 1 setting ignored') : T(`⚠ config.json : ${w.length} réglages ignorés`, `⚠ config.json: ${w.length} settings ignored`);
  for (const x of w) { const li = document.createElement('li'); li.textContent = x; ul.appendChild(li); }
  d.append(sm, ul); e.appendChild(d);
}
const short = p => { const s = p || '', pre = ui().pathPrefix || ''; return (pre && s.toLowerCase().startsWith(pre.toLowerCase()) ? s.slice(pre.length).replace(/^[\\/]+/, '') : s) || s; };
const norm = t => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Lien avec le serveur (voir tick) : déclaré tôt, post() et l'envoi le lisent.
const link = { boot: null, page: null, down: null, reload: false };   // down : { since, tries, why } pendant une coupure
let ticking = false;
const say = t => { notice = t; $('live').textContent = t; setTimeout(() => { if (notice === t) notice = null; }, 5000); };
const label = it => it.title || it.name || String(it.pid || it.sessionId.slice(0, 8));
// Une session qui a fini son tour « demande » quelque chose si la fin de son dernier message est une
// question ou sollicite un accord. Simple heuristique : sinon elle est « terminé, à relire ».
const tailOf = r => (r || '').trim().split(/\n\s*\n/).slice(-2).join('\n');
// OFFRE EN FIN DE MESSAGE (« Je peux préparer ce message si tu veux ») : la dernière phrase propose quelque chose, même
// après un compte rendu qui se dit clos. Même règle que `endsWithOffer` dans server/src/asks-judge.ts. Pure : testée.
function offers(r) {
  const t = (r || '').replace(/[*_`#>]/g, '').trim();
  if (!t) return false;
  const last = (t.split(/\n\s*\n/).pop() || '').split(/(?<=[.!?…])\s+/).filter(x => x.trim()).pop() || '';
  return /^(je peux|je pourrais|on peut|on pourrait|i can|i could|want me to|shall i)\b/i.test(last.trim())
    || /(^|[^\p{L}])(si tu veux|si vous voulez|si tu le souhaites|si vous le souhaitez|if you want|if you'd like|if you like)([^\p{L}]|$)/iu.test(last);
}
// Aussi la consigne à dire entre guillemets (« Dis « envoie » et je le poste », « Réponds « go » ») : sans elle, une
// session qui attend ce mot finissait « à relire », donc rangée dans ⏳ Attente Teams quand elle avait aussi écrit à
// un collègue — invisible alors que c'est à toi de jouer.
const asks = r => { const t = tailOf(r); return /\?\s*$/m.test(t) || /\b(le go|ton go|votre go|ton accord|votre accord|feu vert|dis-moi|dites-moi|donne-moi|donnez-moi|veux-tu|voulez-vous|souhaites-tu|souhaitez-vous|à toi de|à vous de|dès que tu|j'attends ton|j'attends ta|let me know|should i)\b/i.test(t)
  || /(^|[^\p{L}])(dis|dites|réponds|répondez|tape|tapez|écris|écrivez|say|reply|type)\s*[«"“]/iu.test(t) || offers(r); };
const lastLine = r => { const l = (r || '').split('\n').map(x => x.trim()).filter(Boolean); return l.length ? l[l.length - 1].replace(/[*`#]/g, '') : ''; };
const TODO = ['waiting', 'ask', 'done'];

// ── Quota des comptes Claude ──
// Relevé par le collecteur du lanceur toutes les 5 min (data.quota, dates en ms). Fonction pure (testée : server/test/page-pure.test.ts) :
// % de la semaine, part de la semaine écoulée, écart au rythme régulier, budget par jour
// jusqu'à la remise, rythme récent (déduit de la projection du collecteur, faite sur les 30 dernières heures).
const WEEK = 7 * 864e5, DAY = 864e5;
function quotaView(q, now) {
  const v = { alias: q.alias || '', active: !!q.active, status: q.status || '', pct: q.weeklyPct ?? null, projected: q.weeklyProjectedPct ?? null, age: q.measuredAt ? now - q.measuredAt : null, from: q.from || '' };
  v.ok = v.pct != null;
  v.expired = !!(q.weeklyResetsAt && q.weeklyResetsAt <= now);                 // remise passée : le relevé ne vaut plus
  v.stale = v.expired || (v.age != null && v.age > 30 * 60000) || (!!v.status && v.status !== 'ok');
  if (q.weeklyResetsAt && !v.expired) { v.reset = q.weeklyResetsAt; v.elapsed = Math.min(100, Math.max(0, 100 * (now - (v.reset - WEEK)) / WEEK)); }
  if (v.ok && v.elapsed != null && !v.expired) {
    v.pace = Math.round(v.pct - v.elapsed);                                     // > 0 : consommé plus vite qu'un rythme régulier
    const days = Math.max(1 / 24, (v.reset - now) / DAY);
    v.budgetPerDay = Math.max(0, 100 - v.pct) / days;                           // ce qu'on peut dépenser par jour sans atteindre 100 %
    if (v.projected != null && v.projected >= v.pct) v.recentPerDay = (v.projected - v.pct) / days;
  }
  v.fullAt = q.weeklyFullAt && q.weeklyFullAt > now && (!v.reset || q.weeklyFullAt < v.reset) && !v.expired ? q.weeklyFullAt : null;
  // Limite propre à un modèle (« Fable ») : même semaine que la limite globale, sa barre porte le même repère.
  v.models = (q.limits || []).filter(l => l.model && l.pct != null).map(l => {
    const reset = l.resetsAt && l.resetsAt > now ? l.resetsAt : null;
    return { name: l.model, pct: l.pct, reset, elapsed: reset ? Math.min(100, Math.max(0, 100 * (now - (reset - WEEK)) / WEEK)) : v.elapsed ?? null,
             level: v.expired ? 'idle' : qLevel(l.pct, 'busy') };
  });
  v.fiveHour = q.fiveHourPct != null ? { pct: q.fiveHourPct, reset: q.fiveHourResetsAt || null } : null;
  v.level = !v.ok || v.expired ? 'idle' : v.fullAt && qLevel(v.pct, 'busy') === 'busy' ? 'ask' : qLevel(v.pct, 'busy');
  return v;
}
const PLAN_FR = p => { const m = /max_(\d+)x/i.exec(p || ''); return m ? 'Max ' + m[1] + 'x' : /pro/i.test(p || '') ? 'Pro' : (p || '').replace(/^default_claude_/, ''); };
const atFr = ms => new Date(ms).toLocaleString(LOCALE, { weekday:'short', hour:'2-digit', minute:'2-digit' });
const inFr = ms => { const m = Math.max(0, Math.round(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? d + T(' j ', ' d ') + h + ' h' : h ? h + ' h ' + String(m % 60).padStart(2, '0') : m + ' min'; };
// Compte à rebours court de la ligne de quota (« ↻ 4 j ») : jours entiers s'il en reste au moins un, sinon heures, puis minutes.
const leftFr = ms => { const m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m / 60);
  return d ? d + T(' j', ' d') : h ? h + ' h' : m + ' min'; };
const pts = n => (n > 0 ? '+' : '') + n + ' pt' + (Math.abs(n) > 1 ? 's' : '');
// Un compte NON connecté ici garde sa dernière mesure locale, parfois vieille de plusieurs jours, alors qu'un autre poste
// où il est connecté le mesure toutes les 15 min. Pour chaque compte relevé ici (sauf le compte connecté, mesuré ici),
// le relevé le plus récent l'emporte, qu'il vienne d'ici ou d'un pair (`host` lu en direct, sinon `last`) ; `from`
// nomme le poste qui l'a pris. Aucun compte vu seulement ailleurs n'est ajouté. PURE (testée) : (data.quota, data.peers).
function quotaWithPeers(quota, peers) {
  const far = [];
  for (const p of peers || []) for (const q of ((p && (p.host || p.last)) || {}).quota || []) if (q && typeof q === 'object' && q.measuredAt) far.push({ q, from: p.name || '' });
  return (quota || []).map(q => {
    if (!q || q.active) return q;
    const same = far.filter(f => (q.uuid && f.q.uuid ? f.q.uuid === q.uuid : !!q.alias && f.q.alias === q.alias) && f.q.measuredAt > (q.measuredAt || 0))
      .sort((a, b) => b.q.measuredAt - a.q.measuredAt)[0];
    return same ? { ...same.q, alias: q.alias || same.q.alias, active: false, from: same.from } : q;
  });
}
const quotas = () => quotaWithPeers(data && data.quota, data && data.peers).map(q => quotaView(q, Date.now()));
// TOUS COMPTES : un pourcentage global n'a pas de sens quand chaque compte a sa remise. Deux grandeurs en ont un :
// - la MARGE : ce qui reste à chaque compte divisé par le temps jusqu'à sa remise, additionné (en % d'un compte par jour) ;
// - la SIMULATION sur une semaine au rythme actuel : on puise d'abord dans le compte dont la remise vient le plus tôt (ce
//   qu'il garde à sa remise est perdu), chaque remise le remplit ; elle dit quand il ne resterait plus rien (`block`),
//   ce qui serait perdu à chaque remise (`losses`) et le compte à utiliser d'abord (`first`).
// Le RYTHME additionne celui des comptes relevés depuis moins d'une heure (connectés ici ou sur un autre poste :
// quotaWithPeers) — un compte que personne ne mesure n'est pas en usage — déduit de leur projection (weeklyProjectedPct),
// à défaut de la moyenne depuis le début de leur semaine.
// Chaque limite propre à un modèle refait le calcul comme si tout l'usage allait à ce modèle (le moins favorable) ; la
// limite la plus contraignante l'emporte (`model`). Un seul compte : null, ses propres chiffres suffisent.
// PURE (testée : page-pure.test.ts) : (relevés après quotaWithPeers, maintenant) → null ou le plan.
function quotaPlan(quota, now) {
  const qs = (quota || []).filter(q => q && q.status === 'ok' && typeof q.weeklyPct === 'number');
  if (qs.length < 2) return null;
  const nextReset = r => { if (!r) return null; while (r <= now) r += WEEK; return r; };
  const left = (pct, r) => (r && r <= now ? 100 : Math.max(0, 100 - pct));
  const fresh = q => !!q.measuredAt && now - q.measuredAt <= 36e5;
  const rateOf = q => { const r = q.weeklyResetsAt, p = q.weeklyProjectedPct;
    if (!r || r <= now) return 0;
    if (p == null) return q.weeklyPct / Math.max(1 / 24, (now - (r - WEEK)) / DAY);   // pas encore de projection : moyenne depuis le début de sa semaine
    return p <= q.weeklyPct ? 0 : (p - q.weeklyPct) / Math.max(1 / 24, (r - now) / DAY); };
  const rate = qs.filter(fresh).reduce((s, q) => s + rateOf(q), 0);
  const acct = (q, model) => {
    const w = left(q.weeklyPct, q.weeklyResetsAt), l = model && (q.limits || []).find(x => x.model === model && x.pct != null);
    return { alias: q.alias || '', rem: l ? Math.min(w, left(l.pct, l.resetsAt || q.weeklyResetsAt)) : w, reset: nextReset(q.weeklyResetsAt) };
  };
  const byReset = (x, y) => (x.reset || Infinity) - (y.reset || Infinity);
  const end = now + WEEK;
  const drain = accts => {
    const a = accts.map(x => ({ ...x }));
    const margin = a.reduce((s, x) => (x.reset ? s + x.rem / Math.max(1 / 24, (x.reset - now) / DAY) : s), 0);
    const first = (a.filter(x => x.rem >= 1).sort(byReset)[0] || {}).alias || null;
    let t = now, block = null; const losses = [], seen = new Set();
    while (t < end) {
      const nx = Math.min(end, ...a.map(x => x.reset).filter(r => r && r > t)), want = rate * (nx - t) / DAY;
      let need = want;
      for (const x of a.slice().sort(byReset)) { const d = Math.min(x.rem, need); x.rem -= d; need -= d; if (need <= 0) break; }
      if (need > 1e-9 && !block) block = { from: Math.round(t + (want - need) / rate * DAY), to: nx < end ? nx : null };
      for (const x of a) if (x.reset === nx) {
        if (!seen.has(x.alias)) { seen.add(x.alias); if (x.rem >= 1) losses.push({ alias: x.alias, at: nx, lost: Math.round(x.rem) }); }
        x.rem = 100; x.reset += WEEK;
      }
      t = nx;
    }
    return { margin, first, block, losses };
  };
  const models = [...new Set(qs.flatMap(q => (q.limits || []).filter(l => l.model && l.pct != null).map(l => l.model)))];
  const sims = [null, ...models].map(m => ({ model: m, ...drain(qs.map(q => acct(q, m))) }));
  const blocked = sims.filter(s => s.block).sort((a, b) => a.block.from - b.block.from);
  const bind = blocked[0] || sims.slice().sort((a, b) => a.margin - b.margin)[0];
  return { accounts: qs.length, rate, margin: bind.margin, model: bind.model, block: bind.block, losses: rate > 0 ? bind.losses : [],
           first: bind.first, until: end, unmeasured: qs.filter(q => !fresh(q)).map(q => q.alias || '') };
}
const quotaPlanNow = () => quotaPlan(quotaWithPeers(data && data.quota, data && data.peers), Date.now());
// Le plan en une puce de la ligne d'état et une phrase du bandeau. PURE (testée) : (plan, maintenant) → { b, text, level, tip }.
function planChip(p, now) {
  const lim = p.model ? T(' (modèle ' + p.model + ')', ' (' + p.model + ' model)') : '';
  const tip = T('Tous comptes — marge : ' + Math.round(p.margin) + ' %/jour (ce qui reste à chaque compte divisé par le temps jusqu\'à sa remise, additionné) · rythme : ' + Math.round(p.rate) + ' %/jour (comptes relevés depuis moins d\'une heure). La simulation suppose qu\'on passe toujours sur le compte dont la remise vient le plus tôt.',
    'All accounts — room: ' + Math.round(p.margin) + '%/day (what each account has left divided by the time to its reset, summed) · pace: ' + Math.round(p.rate) + '%/day (accounts read less than an hour ago). The simulation assumes you always move to the account whose reset comes first.');
  if (p.block) return { b: '⛔', text: T('à court ' + atFr(p.block.from), 'out ' + atFr(p.block.from)), level: p.block.from - now < DAY ? 'waiting' : 'ask',
    tip: T('À ce rythme, plus rien ' + atFr(p.block.from) + (p.block.to ? ' jusqu\'à ' + atFr(p.block.to) : '') + lim + '. ', 'At this pace, nothing left ' + atFr(p.block.from) + (p.block.to ? ' until ' + atFr(p.block.to) : '') + lim + '. ') + tip };
  return { b: '∑', text: T('marge ' + Math.round(p.margin) + ' %/j', 'room ' + Math.round(p.margin) + '%/d'), level: '',
    tip: (p.rate > 0 ? T('À ce rythme, aucune coupure d\'ici ' + atFr(p.until) + '. ', 'At this pace, no cut before ' + atFr(p.until) + '. ') : T('Aucun compte en usage relevé : pas de rythme. ', 'No account in use measured: no pace. ')) + tip };
}
function quotaBar(v) {
  const b = el('div', 'qbar ' + v.level); const f = el('i'); f.style.width = Math.min(100, v.pct || 0) + '%'; b.append(f);
  if (v.elapsed != null) { const m = el('u'); m.style.left = v.elapsed + '%'; m.title = T(Math.round(v.elapsed) + ' % de la semaine écoulée', Math.round(v.elapsed) + '% of the week elapsed'); b.append(m); }
  return b;
}
// MODE DÉGRADÉ des propositions de prompt. Claude Code cesse d'en générer dès que le quota n'est plus « allowed »
// (une limite active en alerte : severity autre que normal) — sauf si CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION est forcée
// (data.promptSuggestion.forced, lue dans ~/.claude/settings.json) ; quota épuisé : plus rien dans tous les cas.
// Sans cette ligne, la ligne 💡 disparaît de la liste sans explication. Pure : (data.quota, data.promptSuggestion, now).
// Seul le compte CONNECTÉ compte : c'est son quota que voient les sessions — un autre compte à 100 % ne coupe rien.
// Compte connecté inconnu (aucun relevé marqué active) : on retombe sur tous les comptes. Compte connecté connu mais
// pas encore mesuré (ligne « pending » du serveur, juste après un /login) : rien — ce n'est pas l'ancien compte qui compte.
function suggestionMode(quota, setting, now) {
  const ok = (quota || []).filter(q => q.status === 'ok'), mine = (quota || []).some(q => q.active) ? ok.filter(q => q.active) : ok;
  const lims = mine.flatMap(q => (q.limits || []).map(l => ({ ...l, reset: l.resetsAt || q.weeklyResetsAt || null })))
    .filter(l => l.active && (!l.reset || l.reset > now));
  const full = lims.filter(l => l.pct != null && l.pct >= 100), warn = lims.filter(l => l.severity && l.severity !== 'normal');
  if (!full.length && !warn.length) return null;
  const back = Math.max(...(full.length ? full : warn).map(l => l.reset || 0)) || null;
  const forced = !!(setting && setting.forced);
  if (full.length) return { level: 'waiting', text: T('💡 mode dégradé : quota épuisé, plus de proposition de prompt', '💡 degraded mode: quota used up, no more prompt suggestions'), back,
    tip: T('Une limite est à 100 % : Claude Code ne génère aucune proposition, même forcée.', 'A limit is at 100%: Claude Code generates no suggestion, even when forced.') };
  if (forced) return { level: 'ask', text: T('💡 mode dégradé : propositions forcées', '💡 degraded mode: suggestions forced'), back,
    tip: T('Quota en alerte : Claude Code couperait les propositions, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION les force (elles consomment un peu de quota).', 'Quota warning: Claude Code would turn suggestions off, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION forces them (they use a little quota).')
      + (setting.since ? T('\nRéglage posé ' + atFr(setting.since) + ' : une session ouverte avant ne le voit qu’après redémarrage.', '\nSetting applied ' + atFr(setting.since) + ': a session opened before only sees it after a restart.') : '') };
  return { level: 'waiting', text: T('💡 mode dégradé : Claude Code ne propose plus de prompt', '💡 degraded mode: Claude Code no longer suggests prompts'), back,
    tip: T('Quota en alerte : Claude Code ne génère plus de proposition de prompt (ligne 💡 de la liste vide).\nPour les garder : CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=true dans le bloc env de ~/.claude/settings.json (nouvelles sessions).', 'Quota warning: Claude Code no longer generates prompt suggestions (the 💡 line of the list is empty).\nTo keep them: CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=true in the env block of ~/.claude/settings.json (new sessions).') };
}
// Bandeau compact de la barre latérale : un compte par ligne (le nom seulement s'il y en a plusieurs).
// ── Signes vitaux du poste (data.vitals, serveur : vitals.ts) ──
// Fonction pure (testée : server/test/page-pure.test.ts) : (relevé, seuils ui.vitals, maintenant) → cases à afficher.
// Les seuils sont en Go LIBRES : orange sous `…WarnGb`, rouge sous `…AlertGb`. Relevé plus vieux que 3 min : estompé.
const VITALS_STALE = 3 * 60000;
function vitalsView(v, levels, now) {
  if (!v || !v.ram) return null;
  const L = levels || { commitWarnGb: 12, commitAlertGb: 8, diskWarnGb: 20, diskAlertGb: 15 };
  const low = (free, warn, alert) => free < alert ? 'waiting' : free < warn ? 'ask' : 'idle';
  const gb = n => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString(LOCALE) + T(' Go', ' GB');
  const cells = [];
  if (v.commit) cells.push({ key: 'commit', big: gb(v.commit.freeGb), label: T('engageable', 'commit'), level: low(v.commit.freeGb, L.commitWarnGb, L.commitAlertGb),
    tip: T('Mémoire engageable libre (mémoire vive + fichier d\'échange, moins ce que les processus ont réservé) : ', 'Free commit memory (RAM + page file, minus what processes reserved): ') + gb(v.commit.freeGb) + T(' sur ', ' of ') + gb(v.commit.totalGb) });
  if (v.disk) cells.push({ key: 'disk', big: gb(v.disk.freeGb), label: T('disque', 'disk'), level: low(v.disk.freeGb, L.diskWarnGb, L.diskAlertGb),
    tip: T('Disque libre : ', 'Free disk: ') + gb(v.disk.freeGb) + T(' sur ', ' of ') + gb(v.disk.totalGb) });
  const ramPct = v.ram.totalGb > 0 ? Math.round((1 - v.ram.freeGb / v.ram.totalGb) * 100) : 0;
  cells.push({ key: 'ram', big: ramPct + ' %', label: T('mém. vive', 'RAM'), level: ramPct >= 95 ? 'waiting' : ramPct >= 85 ? 'ask' : 'idle',
    tip: T('Mémoire vive utilisée : ', 'RAM in use: ') + ramPct + T(' % — ', '% — ') + gb(v.ram.freeGb) + T(' libres sur ', ' free of ') + gb(v.ram.totalGb) });
  if (v.cpu != null) cells.push({ key: 'cpu', big: v.cpu + ' %', label: T('proc.', 'CPU'), level: v.cpu >= 95 ? 'ask' : 'idle', tip: T('Charge du processeur : ', 'CPU load: ') + v.cpu + ' %' });
  // Le serveur lui-même (v.self, serveur : self.ts) : sa mémoire — réservée auprès du système quand elle est connue,
  // sinon résidente —, orange à 2 Go, rouge à 4 Go ; orange aussi quand sa boucle a pris 2 s de retard en 5 min.
  if (v.self) {
    const s = v.self, m = s.commitMb != null ? s.commitMb : s.rssMb, mo = n => n >= 1024 ? gb(n / 1024) : Math.round(n).toLocaleString(LOCALE) + T(' Mo', ' MB');
    const heavy = m >= 4096 ? 'waiting' : m >= 2048 ? 'ask' : 'idle', frozen = heavy === 'idle' && s.lagMs >= 2000;
    const sec = (s.lagMs / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + ' s', mn = Math.max(0, Math.floor((s.at - s.startedAt) / 60000));
    const up = mn < 60 ? mn + ' min' : mn < 1440 ? Math.floor(mn / 60) + ' h ' + String(mn % 60).padStart(2, '0') : Math.floor(mn / 1440) + T(' j ', ' d ') + Math.floor(mn % 1440 / 60) + ' h';
    cells.push({ key: 'self', big: frozen ? sec : mo(m), label: frozen ? T('serveur figé', 'server stalled') : T('serveur', 'server'), level: frozen ? 'ask' : heavy,
      tip: T('Sessions Desk lui-même, démarré depuis ', 'Sessions Desk itself, up for ') + up + T(' : ', ': ')
        + (s.commitMb != null ? mo(s.commitMb) + T(' réservés, ', ' reserved, ') : '') + mo(s.rssMb) + T(' en mémoire vive', ' in RAM')
        + (s.growthMb != null ? T(' ; sur la dernière heure : ', '; over the last hour: ') + (s.growthMb >= 0 ? '+' : '−') + mo(Math.abs(s.growthMb)) + '/h' : '')
        + '\n  ' + T('tas JavaScript ', 'JavaScript heap ') + mo(s.heapMb) + T(' sur ', ' of ') + mo(s.heapTotalMb) + T(' · tampons ', ' · buffers ') + mo(s.buffersMb)
        + (s.kept ? T(' · lectures gardées : ', ' · kept reads: ') + s.kept.files + T(' fichiers, ', ' files, ') + mo(s.kept.mb) : '')
        + '\n  ' + (s.cpu != null ? T('processeur : ', 'CPU: ') + s.cpu + T(' % d\'un cœur · ', '% of one core · ') : '') + T('boucle : ', 'event loop: ') + sec + T(' de retard au pire en 5 min', ' late at worst in 5 min') });
  }
  const procs = (v.procs || []).slice(0, 5).map(p => p.name + ' ×' + p.count + ' — ' + gb(p.gb));
  return { cells, stale: now - v.at > VITALS_STALE, procs,
    tip: cells.map(c => c.tip).join('\n') + (procs.length ? '\n\n' + T('Processus qui réservent le plus de mémoire :', 'Processes reserving the most memory:') + '\n' + procs.join('\n') : '') };
}
function renderVitals() {
  const box = $('vitals'); if (!box) return;
  const v = vitalsView(data && data.vitals, ui().vitals, Date.now());
  const sig = v ? v.cells.map(c => c.key + c.big + c.level).join('|') + '|' + v.stale + '|' + v.tip : '';
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.replaceChildren();
  if (!v) return;
  box.className = v.stale ? 'stale' : ''; box.title = v.tip + (v.stale ? '\n\n' + T('Relevé ancien : le serveur ne mesure plus.', 'Old reading: the server is no longer measuring.') : '');
  for (const c of v.cells) { const d = el('span', 'vcell ' + c.level); d.append(el('b', null, c.big), ' ' + c.label); box.append(d); }
}
// ── Ligne de signaux, sous les signes vitaux : ce qui se surveille HORS des sessions, une case chacun — ce que
// surveille un automate (`health` de /api/automations : la santé de la production, par exemple), l'état de déploiement
// (module « deployments »), les exécutions GitHub Actions des dépôts suivis (data.workflows, serveur : workflows.ts),
// la connexion des outils en ligne de commande du poste (data.connections, serveur : connections.ts).
// Un clic ouvre le détail : la passe, l'écran des déploiements, la page du dépôt ; quand la branche principale est
// rouge, un menu — le job en échec sur GitHub, ou « Enquêter » (investigateRun) ; sur un outil, il ouvre un terminal
// sur la commande de connexion déclarée (à distance ou en lecture seule : il la copie).
// Dernière case : les serveurs MCP tombés en cours de session (`mcpDown` de chaque session ouverte), tous réunis — la
// connexion d'un serveur MCP n'a pas de commande à interroger, seules les sessions la disent. Un clic ouvre la
// première session touchée.
// Les AUTRES POSTES du propriétaire (`peers`) ont chacun leur case : joignable, ou injoignable depuis quand et
// pourquoi — ses sessions quittent alors la liste, et rien d'autre ne le dirait. Un clic ouvre l'écran « Postes ».
// signalsView est PURE (testée : server/test/signals-page.test.ts) : (automates, déploiement, exécutions, maintenant,
// connexions, sessions aux serveurs MCP tombés ou arrêtées sur le navigateur [{ key, label, down, browser }], autres postes [{ name, ok, at, error, since, n }]) → cases. `dep` est préparé par renderSignals (versionsView) ; null : module éteint ou relevé absent.
function signalsView(autos, dep, flows, now, conns, mcp, peers) {
  const cells = [], SIGNAL_STALE = 5 * 60000;
  const since = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + T(' j', ' d'); };
  const read = at => T('relevé il y a ', 'read ') + since(now - at) + T('', ' ago');
  for (const a of autos || []) {
    const h = a.health; if (!h) continue;
    const stale = now - h.at > (a.everyMinutes ? a.everyMinutes * 2.5 : 1440) * 60000;
    cells.push({ key: 'health:' + a.id, icon: a.icon || '🩺', label: a.label, big: h.label, stale, go: { pass: a.id + ':' + h.run },
      level: h.level === 'error' ? 'waiting' : h.level === 'warn' ? 'ask' : h.level === 'ok' ? 'busy' : 'idle',
      tip: a.label + T(' : ', ': ') + h.label + ' — ' + read(h.at) + (h.dryRun ? T(' (passe à blanc)', ' (dry run)') : '') + (h.summary ? '\n' + h.summary : '')
        + (stale ? '\n' + T('Relevé ancien : l’automate ne passe plus ?', 'Old reading: is the script still running?') : '') });
  }
  if (dep) {
    const stale = !!dep.error || dep.at == null || now - dep.at > 20 * 60000;
    cells.push({ key: 'deploy', icon: '🚀', label: dep.label || T('production', 'production'), stale, go: { view: 'deploys' },
      big: dep.late || !dep.pending ? dep.big : dep.pending + T(' en attente', ' pending'), level: dep.late ? 'ask' : dep.settled ? 'busy' : 'idle',
      tip: (dep.label || T('Production', 'Production')) + (dep.at != null ? ' — ' + read(dep.at) : '') + (dep.error ? T(' · lecture en échec', ' · read failed') : '')
        + (dep.pending ? '\n' + dep.pending + T(' commit(s) en attente de déploiement', ' commit(s) awaiting deployment') : '')
        + dep.lines.map(l => '\n' + l.name + ' ' + l.sha + ' — ' + l.text).join('') });
  }
  for (const r of (flows && flows.repos) || []) {
    const red = r.main.filter(w => w.state === 'failed'), run = r.running || 0, never = r.at == null;
    const line = x => x.workflow + ' · ' + x.branch + (x.title ? ' — ' + x.title : '') + T(' (il y a ', ' (') + since(now - x.at) + T(')', ' ago)');
    const tip = [r.repo + (r.branch ? ' — ' + r.branch : '') + (never ? '' : ' — ' + read(r.at))];
    if (r.error) tip.push(T('Lecture en échec : `gh` absent, non connecté, ou dépôt inconnu.', 'Read failed: `gh` missing, not signed in, or unknown repository.'));
    for (const w of r.main) {
      tip.push((w.state === 'failed' ? '✗ ' : w.state === 'ok' ? '✓ ' : '· ') + w.workflow + (w.running ? ' ⏳' : '') + (w.title ? ' — ' + w.title : '') + T(' (il y a ', ' (') + since(now - w.at) + T(')', ' ago)'));
      // Ce qui a cassé (serveur : `broken`, lu une fois par exécution en échec) : le job, son étape, les autres jobs en échec.
      const k = w.state === 'failed' && w.broken;
      if (k) tip.push('   ↳ ' + T('job « ' + k.job + ' »', 'job "' + k.job + '"') + (k.step ? T(' › étape « ' + k.step + ' »', ' › step "' + k.step + '"') : '') + (k.more ? T(' (+' + k.more + ' autre' + (k.more > 1 ? 's' : '') + ' en échec)', ' (+' + k.more + ' more failed)') : ''));
    }
    if (!never && !r.main.length) tip.push(T('Aucune exécution récente sur la branche principale.', 'No recent run on the main branch.'));
    if (run) tip.push('', T('En cours (' + run + ') :', 'Running (' + run + '):'), ...r.active.map(line));
    if (r.failed.length) tip.push('', T('En échec sur d’autres branches (24 h) :', 'Failed on other branches (24 h):'), ...r.failed.map(line));
    cells.push({ key: 'flow:' + r.repo, icon: '⚙', label: r.repo.split('/').pop(), stale: !never && (!!r.error || now - r.at > SIGNAL_STALE), tip: tip.join('\n'),
      big: never ? (r.error ? '⚠' : '…') : (red.length ? '✗ ' + (red.length === 1 ? red[0].workflow : red.length) : r.main.length ? '✓' : '–') + (run ? ' ⏳' + run : ''),
      level: never ? (r.error ? 'ask' : 'idle') : red.length ? 'waiting' : r.main.some(w => w.state === 'ok') ? 'busy' : 'idle',
      go: { url: (red[0] && ((red[0].broken && red[0].broken.url) || red[0].url)) || r.url || null,
        red: red.slice(0, 4).map(w => ({ repo: r.repo, dir: r.dir || '', branch: w.branch, workflow: w.workflow, id: w.id, url: w.url, title: w.title, broken: w.broken || null })) } });
  }
  // Un outil en ligne de commande : vert connecté, rouge à reconnecter, orange quand sa commande ne se lance pas.
  for (const c of (conns && conns.list) || []) {
    const never = c.state == null, lost = c.state === 'down', gone = c.state === 'missing';
    // Sonde « chrome » : un Chrome de CE poste fait-il tourner l'extension ? Fermé est un état normal : orange, pas rouge.
    if (c.kind === 'chrome') {
      const off = c.state === 'off', none = c.state === 'unsupported';
      const tip = [c.label + T(' : ', ': ') + (never ? T('pas encore vérifié', 'not checked yet') : none ? T('non pris en charge sur ce système', 'not supported on this system') : off ? T('aucun Chrome de ce poste ne fait tourner l’extension', 'no Chrome on this machine is running the extension') : T('l’extension tourne dans un Chrome de ce poste', 'the extension is running in a Chrome on this machine'))
        + (c.at != null && !none ? ' — ' + T('vérifié il y a ', 'checked ') + since(now - c.at) + T('', ' ago') : '')];
      if (off && c.since != null) tip.push(T('Fermé depuis ', 'Closed for ') + since(now - c.since));
      if (c.detail) tip.push(T('Navigateur apparié à Claude Code sur ce poste : ', 'Browser paired with Claude Code on this machine: ') + c.detail);
      if (off) tip.push(T('Une session qui pilote le navigateur échouerait, ou piloterait le Chrome d’un autre poste connecté au même compte.', 'A session driving the browser would fail, or would drive the Chrome of another machine connected to the same account.'));
      else if (!never && !none) tip.push(T('Ne dit pas que l’extension est connectée au compte : seule une session le sait.', 'Does not tell that the extension is signed in to the account: only a session knows.'));
      if (c.error) tip.push(T('Dernière vérification sans réponse : l’état affiché est celui d’avant.', 'The last check did not answer: the state shown is the previous one.'));
      // Un autre poste est apparié au même navigateur que celui-ci : l'un des deux pilote le Chrome de l'autre.
      const twin = Array.isArray(c.clash) && c.clash.length ? c.clash : null;
      if (twin) tip.push(T('Apparié au même navigateur que ' + twin.join(', ') + ' : l’un des deux postes pilote le Chrome de l’autre. Sur le poste en trop, choisir son propre Chrome (/chrome).', 'Paired with the same browser as ' + twin.join(', ') + ': one of the two machines drives the other’s Chrome. On the extra one, pick its own Chrome (/chrome).'));
      cells.push({ key: 'conn:' + c.id, icon: c.icon || '🌐', label: c.label, stale: !!c.error, tip: tip.join('\n'),
        big: never ? '…' : none ? '–' : off ? T('fermé', 'closed') : twin ? T('apparié en double', 'paired twice') : '✓', level: never || none ? 'idle' : off || twin ? 'ask' : 'busy', go: { copy: '', login: '' }, chrome: true });
      continue;
    }
    const tip = [c.label + T(' : ', ': ') + (never ? T('pas encore vérifié', 'not checked yet') : lost ? T('à reconnecter', 'sign-in needed') : gone ? T('commande introuvable', 'command not found') : T('connecté', 'signed in'))
      + (c.detail ? ' — ' + c.detail : '') + (c.at != null ? ' — ' + T('vérifié il y a ', 'checked ') + since(now - c.at) + T('', ' ago') : '')];
    if (lost && c.since != null) tip.push(T('Déconnecté depuis ', 'Signed out for ') + since(now - c.since));
    if (gone) tip.push(T('La commande `check` de cet outil n’a pas pu être lancée. Sous Windows, un outil qui est un script (.cmd, .ps1) se déclare avec son interpréteur : "cmd", "/c", …', 'The `check` command of this tool could not be started. On Windows, a tool that is a script (.cmd, .ps1) is declared with its interpreter: "cmd", "/c", …'));
    if (c.error) tip.push(T('Dernière vérification sans réponse : l’état affiché est celui d’avant.', 'The last check did not answer: the state shown is the previous one.'));
    if (c.login) tip.push(T('Clic : ouvrir un terminal sur « ' + c.login + ' » (à distance : la copier)', 'Click: open a terminal on "' + c.login + '" (remotely: copy it)'));
    cells.push({ key: 'conn:' + c.id, icon: c.icon || '🔑', label: c.label, stale: !!c.error, tip: tip.join('\n'),
      big: never ? '…' : lost ? T('à reconnecter', 'sign in') : gone ? T('introuvable', 'not found') : '✓',
      level: never ? 'idle' : lost ? 'waiting' : gone ? 'ask' : 'busy', go: { copy: c.login || '', login: c.login ? c.id : '' } });
  }
  // Un autre poste : vert joignable, orange injoignable (éteint ou en veille : état normal, mais ses sessions manquent).
  for (const p of peers || []) {
    if (!p || !p.name) continue;
    const down = !p.ok && !!p.error, tip = [];
    if (p.ok) tip.push(T('Poste « ' + p.name + ' » : joignable — ' + (p.n || 0) + ' session(s) ouverte(s) dans la liste', 'Machine "' + p.name + '": reachable — ' + (p.n || 0) + ' open session(s) in the list'));
    else if (down) {
      tip.push(T('Poste « ' + p.name + ' » injoignable', 'Machine "' + p.name + '" unreachable') + (p.since ? T(' depuis ', ' for ') + since(now - p.since) : '') + T(' : ', ': ') + p.error);
      tip.push(p.at ? T('Dernière lecture réussie il y a ', 'Last successful read ') + since(now - p.at) + T('', ' ago') : T('Jamais lu depuis le démarrage de ce serveur', 'Never read since this server started'));
      tip.push(T('Ses sessions ne sont plus dans la liste tant qu’il ne répond pas. Éteint ou en veille : c’est attendu.', 'Its sessions are out of the list until it answers. Powered off or asleep: that is expected.'));
    } else tip.push(T('Poste « ' + p.name + ' » : pas encore lu', 'Machine "' + p.name + '": not read yet'));
    tip.push(T('Clic : ouvrir l’écran « Postes »', 'Click: open the "Machines" screen'));
    cells.push({ key: 'peer:' + p.name, icon: '🖧', label: p.name, stale: false, tip: tip.join('\n'), go: { view: 'hosts' },
      big: p.ok ? '✓' : down ? T('injoignable', 'unreachable') + (p.since ? ' ' + since(now - p.since) : '') : '…', level: p.ok ? 'busy' : down ? 'ask' : 'idle' });
  }
  // Sessions à voir côté navigateur (browserTag) : arrêtées sur le choix du navigateur ou sur l'extension, ou qui
  // pilotent un Chrome qui n'est pas celui de ce poste. Dites par la case « Chrome » du poste quand elle existe,
  // sinon par une case à elles ; un clic ouvre la première.
  const nav = (mcp || []).filter(s => s.browser);
  if (nav.length) {
    let cell = cells.find(c => c.chrome);
    if (!cell) { cell = { key: 'browser', icon: '🌐', label: 'Chrome', stale: false, tip: '', big: '', level: 'idle', go: {} }; cells.push(cell); }
    const lines = [T('Sessions à voir côté navigateur :', 'Sessions to look at, browser side:'), ...nav.slice(0, 6).map(s => s.label + ' — ' + s.browser.text), ...(nav.length > 6 ? ['…'] : []),
      '', T('État du dernier appel au navigateur de chaque session. Clic : ouvrir « ' + nav[0].label + ' ».', 'State as of each session’s last browser call. Click: open "' + nav[0].label + '".')];
    cell.tip = (cell.tip ? cell.tip + '\n\n' : '') + lines.join('\n');
    cell.big = nav.length === 1 ? nav[0].browser.text : nav.length + T(' sessions à voir', ' sessions to look at');
    cell.level = nav.some(s => s.browser.level === 'waiting') ? 'waiting' : 'ask'; cell.go = { session: nav[0].key };
  }
  // Serveurs MCP à reconnecter : par serveur, les sessions où il est tombé ; le plus répandu d'abord.
  const byServer = new Map();
  for (const s of mcp || []) for (const name of s.down || []) { if (!byServer.has(name)) byServer.set(name, []); byServer.get(name).push(s); }
  if (byServer.size) {
    const short = name => String(name).replace(/^claude\.ai /, '');
    const servers = [...byServer].sort((a, b) => b[1].length - a[1].length || short(a[0]).localeCompare(short(b[0])));
    const [first, firstIn] = servers[0], n = firstIn.length;
    const tip = [T('Serveurs MCP à reconnecter, connectés plus tôt dans ces sessions :', 'MCP servers to reconnect, connected earlier in these sessions:')];
    for (const [name, list] of servers) tip.push(short(name) + ' — ' + (list.length > 1 ? list.length + T(' sessions : ', ' sessions: ') : '') + list.slice(0, 4).map(s => s.label).join(', ') + (list.length > 4 ? '…' : ''));
    tip.push('', T('État du dernier début de tour de chaque session. Clic : ouvrir « ' + firstIn[0].label + ' » ; son détail propose de reconnecter (/mcp reconnect all), ou /mcp pour un serveur à authentifier.', 'State as of each session’s last turn start. Click: open "' + firstIn[0].label + '"; its detail offers to reconnect (/mcp reconnect all), or /mcp for a server that needs signing in.'));
    cells.push({ key: 'mcp', icon: '🔌', label: 'MCP', stale: false, level: 'ask', tip: tip.join('\n'), go: { session: firstIn[0].key },
      big: servers.length === 1 ? short(first) + (n > 1 ? ' ×' + n : '') : servers.length + T(' à reconnecter', ' to reconnect') });
  }
  return cells.length ? { cells } : null;
}
// Enquêter sur une exécution en échec dans une session NEUVE. investigateRun est PURE (testée par
// server/test/investigate-page.test.ts) : l'échec (une entrée de `go.red` de signalsView) → le formulaire « Nouvelle
// session » prérempli ({ title, prompt, tags, note }). Rien n'est lancé : on relit, on choisit le dossier, on lance.
function investigateRun(f) {
  const k = f.broken, view = '`gh run view ' + f.id + ' --repo ' + f.repo;
  const prompt = T(
    'Sur la branche `' + f.branch + '` du dépôt ' + f.repo + ', le workflow GitHub Actions « ' + f.workflow + ' » est en échec.\n'
    + 'Exécution n° ' + f.id + (f.title ? ' — ' + f.title : '') + (f.url ? '\n' + f.url : '')
    + (k ? '\nCe qui a cassé : job « ' + k.job + ' »' + (k.step ? ', étape « ' + k.step + ' »' : '') + (k.more ? ' (+' + k.more + ' autre' + (k.more > 1 ? 's' : '') + ' en échec)' : '') + '.' : '') + '\n\n'
    + '1. Lis les journaux de l’échec : ' + view + ' --log-failed` (la liste des jobs : ' + view + '`).\n'
    + '2. Trouve la cause : compare avec le commit en cause et avec la dernière exécution verte de ce workflow ; dis si c’est le code, un test, ou l’environnement d’exécution (panne passagère).\n'
    + '3. Vérifie ce que tu peux vérifier ici (lire le code, relancer le test en local) au lieu de le supposer.\n\n'
    + 'Ne pousse rien, ne relance pas l’exécution et ne modifie aucun fichier sans me le demander. Rends-moi la cause, sa preuve (l’extrait du journal) et le correctif que tu proposes.',
    'On branch `' + f.branch + '` of the repository ' + f.repo + ', the GitHub Actions workflow "' + f.workflow + '" is failing.\n'
    + 'Run no. ' + f.id + (f.title ? ' — ' + f.title : '') + (f.url ? '\n' + f.url : '')
    + (k ? '\nWhat broke: job "' + k.job + '"' + (k.step ? ', step "' + k.step + '"' : '') + (k.more ? ' (+' + k.more + ' more failed)' : '') + '.' : '') + '\n\n'
    + '1. Read the logs of the failure: ' + view + ' --log-failed` (the list of jobs: ' + view + '`).\n'
    + '2. Find the cause: compare with the commit involved and with the last green run of this workflow; say whether it is the code, a test, or the runner’s environment (a passing outage).\n'
    + '3. Check what you can check here (read the code, run the test locally) instead of assuming it.\n\n'
    + 'Push nothing, do not re-run the workflow and change no file without asking me. Give me the cause, its proof (the log excerpt) and the fix you propose.');
  return { title: T('Échec de « ' + f.workflow + ' » sur ' + f.repo.split('/').pop(), 'Failure of "' + f.workflow + '" on ' + f.repo.split('/').pop()), prompt, tags: [],
    note: T('Premier message prérempli à partir de l’exécution en échec : relis-le, ajuste-le, puis « Lancer ». ', 'First message prefilled from the failed run: read it, adjust it, then "Launch". ')
      + (f.dir ? T('Dossier proposé : le dossier principal de ce dépôt sur ce poste.', 'Folder offered: the main folder of this repository on this machine.') : T('Aucun dossier de ce dépôt n’est connu sur ce poste : choisis-le.', 'No folder of this repository is known on this machine: choose it.'))
      + T(' Rien n’est lancé d’ici.', ' Nothing is launched from here.') };
}
function signalsNow() {
  const D = !deploysOff() && deployData && deployData.present ? deployData : null;
  let dep = null;
  if (D) {
    const p = versionsView({ at: D.at, launcher: null, prod: { label: D.label, at: D.at, error: D.error, components: D.components } }, D.now).prod;
    dep = { label: D.label, at: D.at, error: D.error, big: p.big, late: p.level === 'ask', lines: p.lines, pending: D.listed ? D.pending.length : 0,
      settled: D.components.length > 0 && D.components.every(c => c.rolledOut && c.pending === 0) };
  }
  // La case « Chrome » apprend si un autre poste est apparié au même navigateur que celui d'ici (browserClash).
  const clash = browserClash(browserPairs()), conns = data && data.connections && clash.length ? { list: data.connections.list.map(c => c.kind === 'chrome' ? { ...c, clash } : c) } : data && data.connections;
  return signalsView(automationsOff() || !autoData ? null : autoData.automations, dep, data && data.workflows, Date.now(), conns,
    allItems().map(it => ({ it, nav: isLive(it) ? browserTag(it.browser, chromeOf(it), browserPlace(it.browser, it.machine, browserPairs())) : null })).filter(x => isLive(x.it) && ((Array.isArray(x.it.mcpDown) && x.it.mcpDown.length) || x.nav))
      .map(x => ({ key: x.it.key, label: label(x.it), down: x.it.mcpDown || [], ...(x.nav ? { browser: x.nav } : {}) })),
    ((data && data.peers) || []).filter(Boolean).map(p => ({ name: p.name, ok: p.ok, at: p.at, error: p.error, since: p.since, n: (p.sessions || []).length })));
}
// Terminal ouvert sur la commande de connexion d'un outil, sur CE poste (serveur : /api/connections/login).
async function openLogin(id, cmd) {
  try { const r = await post('/api/connections/login?id=' + encodeURIComponent(id)); say(r.error || T('terminal ouvert sur « ' + cmd + ' »', 'terminal opened on "' + cmd + '"')); }
  catch { say(T('échec de la demande', 'request failed')); }
}
function renderSignals() {
  const box = $('signals'); if (!box) return;
  const v = signalsNow();
  const sig = v ? v.cells.map(c => [c.key, c.icon, c.label, c.big, c.level, c.stale, c.tip, c.go.url || '', c.go.view || '', c.go.copy || '', c.go.session || '', canWrite && c.go.red ? c.go.red.map(f => f.id + ':' + f.dir).join(',') : ''].join('\u0001')).join('\u0002') : '';
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.replaceChildren();
  if (!v) return;
  for (const c of v.cells) {
    const b = el('button', 'scell ' + c.level + (c.stale ? ' stale' : '')); b.type = 'button'; b.title = c.tip;
    b.append(c.icon + ' ' + c.label + ' ', el('b', null, c.big)); b.dataset.key = c.key;
    // Branche principale en échec : le clic ouvre un menu — voir l'exécution, ou enquêter dans une session neuve.
    if (canWrite && c.go.red && c.go.red.length) {
      const wrap = el('span', 'amenu'), pop = el('div', 'ampop'); pop.hidden = true; b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
      const row = (text, title, fn) => { const x = el('button', null, text); x.type = 'button'; x.title = title; x.onclick = () => { closeActionMenus(); fn(); }; pop.append(x); };
      if (c.go.url) row(T('Voir sur GitHub ↗', 'View on GitHub ↗'), c.go.url, () => window.open(c.go.url, '_blank', 'noopener'));
      for (const f of c.go.red) row(T('🔎 Enquêter : ', '🔎 Investigate: ') + f.workflow, T('Ouvrir « Nouvelle session » préremplie sur cet échec ; rien n’est lancé sans toi', 'Open "New session" prefilled on this failure; nothing is launched without you'), () => openNew(null, investigateRun(f), f.dir || null));
      b.onclick = e => { e.stopPropagation(); const open = pop.hidden; closeActionMenus(); pop.hidden = !open; b.setAttribute('aria-expanded', String(open)); };
      wrap.append(b, pop); box.append(wrap); continue;
    }
    b.onclick = () => { if (c.go.pass) openPass(c.go.pass); else if (c.go.view === 'deploys') openDeploys(); else if (c.go.view === 'hosts') openHosts(); else if (c.go.url) window.open(c.go.url, '_blank', 'noopener');
      else if (c.go.session) { if (byKey(c.go.session)) select(c.go.session, true); }
      else if (c.go.login && !REMOTE && canWrite) void openLogin(c.go.login, c.go.copy);
      else if (c.go.copy) navigator.clipboard.writeText(c.go.copy).then(() => say(T('commande copiée : ', 'command copied: ') + c.go.copy), () => say(T('copie refusée par le navigateur', 'copy refused by the browser'))); };
    box.append(b);
  }
}
// ── Ligne d'état de la colonne : quota, poste et signaux résumés en UNE ligne ; le détail (les trois bandeaux) se déplie
// au clic (gardé dans ce navigateur). Repliée, la ligne dit le quota du compte connecté et, en couleur, tout ce qui a
// franchi un seuil : rien d'anormal ne reste caché. statusChips est PURE (testée : server/test/status-page.test.ts) :
// (quotas mesurés, mode dégradé des propositions, signes vitaux, signaux) → pastilles { b, text, level, tip }.
function statusChips(qs, sm, vit, sig) {
  const out = [], alert = l => l === 'ask' || l === 'waiting' ? l : '';
  const mine = (qs || []).some(v => v.active) ? qs.filter(v => v.active) : qs || [];
  for (const v of mine) {
    out.push({ b: Math.round(v.pct) + ' %', text: mine.length > 1 ? v.alias.split('@')[0] : T('semaine', 'week'), level: alert(v.level), tip: T('Quota hebdomadaire Claude', 'Claude weekly quota') });
    for (const m of v.models || []) out.push({ b: Math.round(m.pct) + ' %', text: m.name, level: alert(m.level), tip: T('Quota hebdomadaire propre au modèle ', 'Weekly quota of the model ') + m.name });
    if (v.resetIn) out.push({ b: '', text: '↻ ' + v.resetIn, level: v.fullAt ? 'ask' : '', tip: v.fullAt ? T('Quota plein avant la remise', 'Quota full before the reset') : T('Remise du quota', 'Quota reset') });
  }
  if (sm) out.push({ b: '💡', text: T('mode dégradé', 'degraded mode'), level: alert(sm.level), tip: sm.tip });
  for (const c of (vit && vit.cells) || []) if (alert(c.level)) out.push({ b: c.big, text: c.label, level: c.level, tip: c.tip });
  for (const c of (sig && sig.cells) || []) if (alert(c.level)) out.push({ b: c.big, text: c.icon + ' ' + c.label, level: c.level, tip: c.tip, ...(c.go && c.go.red && c.go.red.length ? { menu: c.key } : {}) });
  if (!out.length && ((vit && vit.cells.length) || (sig && sig.cells.length))) out.push({ b: '', text: T('poste et signaux : rien à signaler', 'machine and signals: all clear'), level: '', tip: '' });
  return out;
}
const STATUS_KEY = 'sd.status';
let statusOpen = (() => { try { return localStorage.getItem(STATUS_KEY) === 'open'; } catch { return false; } })();
function renderStatus() {
  const line = $('statusline'), more = $('statusmore'); if (!line || !more) return;
  const now = Date.now(), qs = quotas().filter(v => v.ok).map(v => ({ ...v, resetIn: v.reset && !v.expired ? leftFr(v.reset - now) : '' }));
  const chips = statusChips(qs, suggestionMode(data && data.quota, data && data.promptSuggestion, now), vitalsView(data && data.vitals, ui().vitals, now), signalsNow());
  { const h = switchHintNow(); if (h) chips.splice(statusChips(qs, null, null, null).length, 0, { b: '', text: switchText(h), level: 'ask', tip: switchTip(h), sw: h.to }); }   // bascule suggérée : à côté du quota
  { const p = quotaPlanNow(); if (p) chips.splice(statusChips(qs, null, null, null).length, 0, planChip(p, now)); }   // tous comptes : juste après le quota du compte connecté
  const sig = statusOpen + '\u0002' + chips.map(c => [c.b, c.text, c.level, c.tip, c.menu || '', c.sw || '', canWrite ? 1 : 0].join('\u0001')).join('\u0002');
  if (line.dataset.sig === sig) return; line.dataset.sig = sig;
  line.hidden = !chips.length; more.hidden = !chips.length || !statusOpen; line.setAttribute('aria-expanded', String(statusOpen));
  line.title = statusOpen ? T('Replier le quota, l’état du poste et les signaux', 'Fold the quota, the machine state and the signals') : T('Déplier le détail : quota, état du poste, signaux', 'Unfold the details: quota, machine state, signals');
  line.replaceChildren(el('span', 'car', statusOpen ? '▾' : '▸'));
  if (statusOpen) { line.append(el('span', 'stc', T('Quota, poste et signaux', 'Quota, machine and signals'))); return; }
  for (const c of chips) {
    const s = el('span', 'stc' + (c.level ? ' ' + c.level : '')); if (c.b) s.append(el('b', null, c.b), ' '); s.append(c.text); if (c.tip) s.title = c.tip; line.append(s);
    // Un dépôt en échec : le clic déplie le détail et ouvre le menu de sa case (voir l'exécution, enquêter).
    if (c.sw && canWrite && !REMOTE) s.onclick = e => { e.stopPropagation(); void accountLogin(c.sw); };
    if (c.menu && canWrite) s.onclick = e => { e.stopPropagation(); if (!statusOpen) line.click(); renderSignals(); setTimeout(() => { const b = [...document.querySelectorAll('#signals .scell')].find(x => x.dataset.key === c.menu); if (b) b.click(); }, 0); };
  }
}
{ const line = document.getElementById('statusline');
  if (line) line.onclick = () => { statusOpen = !statusOpen; try { if (statusOpen) localStorage.setItem(STATUS_KEY, 'open'); else localStorage.removeItem(STATUS_KEY); } catch {} renderStatus(); }; }
function renderQuota() {
  const box = $('quota'); if (!box) return;
  const all = quotas(), vs = all.filter(v => v.ok);
  const known = all.some(v => v.active), wait = all.find(v => v.active && !v.ok);   // compte connecté pas encore mesuré
  const named = v => vs.length > 1 || (known && !v.active);                       // le nom dès qu'un relevé n'est pas celui des sessions
  const sm = suggestionMode(data && data.quota, data && data.promptSuggestion, Date.now());
  const sig = (wait ? 'wait:' + wait.alias + ':' + wait.status + '|' : '') + vs.map(v => [v.alias, v.pct, v.level, v.fullAt, v.stale, Math.round(v.elapsed || 0), v.reset ? leftFr(v.reset - Date.now()) : '', v.models.map(m => m.name + '=' + m.pct + m.level).join(',')].join(':')).join('|') + '|' + (sm ? sm.text + sm.back : '');
  const sw = switchHintNow(), plan = quotaPlanNow(), pc = plan ? planChip(plan, Date.now()) : null;
  const sigA = sig + '|' + vs.map(v => v.active ? 1 : 0).join('') + '|' + (sw ? switchText(sw) + (canWrite ? 'w' : 'r') : '') + '|' + (pc ? pc.text + pc.tip : '');           // compte connecté : la mise en avant suit la bascule /login
  if (box.dataset.sig === sigA) return; box.dataset.sig = sigA; box.replaceChildren();
  for (const v of vs) {
    const d = el('div', 'qline' + (v.stale ? ' stale' : '') + (v.active && vs.length > 1 ? ' active' : ''));
    d.title = T('Quota hebdomadaire Claude', 'Claude weekly quota') + (named(v) ? ' — ' + v.alias : '') + (v.active ? T(' (compte connecté, celui que consomment les sessions)', ' (signed-in account, the one sessions use)') : '') + T(' · cliquer : détail dans la vue d\'ensemble', ' · click: details in the overview');
    const txt = el('span', 'qt');
    txt.append(el('b', null, Math.round(v.pct) + ' %'), (named(v) ? ' ' + v.alias.split('@')[0] : T(' semaine', ' week')));   // plusieurs comptes, ou pas le compte connecté : le nom prend la place de « semaine » (dit par l'infobulle)
    // Bandeau étroit : toujours le compte à rebours jusqu'à la remise, orange si le quota sera plein avant ; les dates en infobulle.
    const info = v.expired ? T('relevé d\'avant la remise', 'reading from before the reset') : v.reset ? '↻ ' + leftFr(v.reset - Date.now()) : '';
    const qx = el('span', 'qx' + (v.fullAt ? ' warn' : ''), info);
    if (v.reset && !v.expired) qx.title = T('Remise du quota ', 'Quota reset ') + atFr(v.reset) + (v.fullAt ? T(' · 100 % atteint ', ' · 100% reached ') + atFr(v.fullAt) : '');
    const main = el('div', 'qcell'); main.append(txt, qx, quotaBar(v)); d.append(main);
    for (const m of v.models) {                                                 // même ligne : une barre par modèle limité à part
      const mc = el('div', 'qcell'), mt = el('span', 'qt'); mt.append(el('b', null, Math.round(m.pct) + ' %'), ' ' + m.name);
      mc.title = T('Quota hebdomadaire propre au modèle ' + m.name, 'Weekly quota of the ' + m.name + ' model');
      mc.append(mt, el('span', 'qx'), quotaBar(m)); d.append(mc);
    }
    d.onclick = () => { if (!v.active) sessionStorage.setItem('cc.qmore', '1');   /* un autre compte : sa carte repliée s'ouvre */ findMode = newMode = bcMode = boardMode = chatsMode = mosaicMode = deployMode = wtMode = hostsMode = reviewMode = false; reviewMode = false; if (launchMode) closeLauncher(); selected = null; sessionStorage.removeItem('cc.sel'); renderList(); renderDetail(true); };
    box.append(d);
  }
  if (wait) {                                                                   // juste après un /login : dire qu'on mesure, ne rien emprunter à l'ancien compte
    const d = el('div', 'qline stale');
    d.title = T('Compte connecté ' + wait.alias + ' : pas encore de relevé, la sonde le mesure (une minute au plus après la bascule).', 'Signed-in account ' + wait.alias + ': no reading yet, the probe is measuring it (within a minute of the switch).');
    const c = el('div', 'qcell'), t = el('span', 'qt'); t.append(el('b', null, '— %'), ' ' + wait.alias.split('@')[0]);
    c.append(t, el('span', 'qx', T('mesure en cours', 'measuring'))); d.append(c);
    box.append(d);
  }
  if (pc) {                                                                     // tous comptes : la date où il ne resterait plus rien, ou la marge
    const d = el('div', 'qdeg' + (pc.level ? ' ' + pc.level : '')); d.title = pc.tip;
    d.append(el('span', null, pc.b + ' ' + T('tous comptes : ', 'all accounts: ') + pc.text), el('span', 'qx', plan.rate > 0 ? T('rythme ' + Math.round(plan.rate) + ' %/j', 'pace ' + Math.round(plan.rate) + '%/d') : ''));
    box.append(d);
  }
  if (sw) {                                                                     // bascule suggérée : un clic ouvre la connexion sur ce compte
    const d = el('div', 'qdeg ask qsw'); d.title = switchTip(sw);
    d.append(el('span', null, switchText(sw)), el('span', 'qx', canWrite && !REMOTE ? T('passer sur ce compte', 'switch to this account') : ''));
    if (canWrite && !REMOTE) d.onclick = () => void accountLogin(sw.to);
    box.append(d);
  }
  if (sm) {
    const d = el('div', 'qdeg ' + sm.level); d.title = sm.tip;
    d.append(el('span', null, sm.text), el('span', 'qx', sm.back ? T('retour ', 'back ') + atFr(sm.back) : ''));
    box.append(d);
  }
}
// Détail dans la vue d'ensemble.
// Par défaut, seul le compte CONNECTÉ (celui que consomment les sessions) : les autres sont repliés sous « autres comptes »,
// estompés comme dans le bandeau. Compte connecté inconnu : tous les comptes, comme avant. Dépliage gardé pour la session.
function quotaSection() {
  const vs = quotas(); if (!vs.length) return null;
  const known = vs.some(v => v.active), split = vs.length > 1 && known;
  const box = el('div', 'qcards'), wrap = el('div'); wrap.append(box);
  let others = box;
  if (split) {
    const more = el('details', 'qmore'); more.open = sessionStorage.getItem('cc.qmore') === '1';
    more.ontoggle = () => sessionStorage.setItem('cc.qmore', more.open ? '1' : '0');
    const n = vs.filter(v => !v.active).length;
    more.append(el('summary', null, T('autres comptes (' + n + ')', 'other accounts (' + n + ')')));
    others = el('div', 'qcards'); more.append(others); wrap.append(more);
  }
  const plan = quotaPlanNow();
  if (plan) {                                                                   // tous comptes : en tête, avant le compte connecté
    const now = Date.now(), pc = planChip(plan, now), short = a => (a || '').split('@')[0];
    const c = el('div', 'qcard ' + (pc.level || 'busy')); c.title = pc.tip;
    const h = el('div', 'qhead'); h.append(el('b', null, Math.round(plan.margin) + T(' %/j', '%/d')), el('span', null, T('tous les comptes (' + plan.accounts + ') · marge', 'all accounts (' + plan.accounts + ') · room')));
    c.append(h);
    const lines = [];
    lines.push([T('rythme', 'pace'), plan.rate > 0 ? T(Math.round(plan.rate) + ' %/jour, comptes relevés depuis moins d\'une heure', Math.round(plan.rate) + '%/day, accounts read less than an hour ago') : T('aucun compte en usage relevé', 'no account in use measured')]);
    if (plan.rate > 0) lines.push([T('à ce rythme', 'at this pace'), plan.block
      ? T('plus rien ' + atFr(plan.block.from) + ' (dans ' + inFr(plan.block.from - now) + ')' + (plan.block.to ? ' jusqu\'à ' + atFr(plan.block.to) : '') + (plan.model ? ' — modèle ' + plan.model : ''),
          'nothing left ' + atFr(plan.block.from) + ' (in ' + inFr(plan.block.from - now) + ')' + (plan.block.to ? ' until ' + atFr(plan.block.to) : '') + (plan.model ? ' — ' + plan.model + ' model' : ''))
      : T('aucune coupure d\'ici ' + atFr(plan.until), 'no cut before ' + atFr(plan.until))]);
    if (plan.first) lines.push([T('d\'abord', 'first'), T(short(plan.first) + ' : sa remise vient le plus tôt', short(plan.first) + ': its reset comes first')]);
    for (const l of plan.losses) lines.push([T('perdu', 'lost'), T('~' + l.lost + ' % de ' + short(l.alias) + ' à sa remise ' + atFr(l.at), '~' + l.lost + '% of ' + short(l.alias) + ' at its reset ' + atFr(l.at))]);
    if (plan.unmeasured.length) lines.push([T('approximatif', 'approximate'), T('relevé ancien pour ' + plan.unmeasured.map(short).join(', ') + ' : connecté nulle part en ce moment, son chiffre est un minimum', 'old reading for ' + plan.unmeasured.map(short).join(', ') + ': signed in nowhere right now, its figure is a minimum')]);
    const dl = el('dl'); for (const [k, x] of lines) dl.append(el('dt', null, k), el('dd', null, x)); c.append(dl);
    box.append(c);
  }
  for (const v of vs) {
    const c = el('div', 'qcard ' + v.level + (v.active && vs.length > 1 ? ' active' : ''));
    const h = el('div', 'qhead'); h.append(el('b', null, v.ok ? Math.round(v.pct) + ' %' : '—'), el('span', null, v.alias + (data.quota.find(q => q.alias === v.alias)?.plan ? ' · ' + PLAN_FR(data.quota.find(q => q.alias === v.alias).plan) : '') + (v.active && vs.length > 1 ? T(' · connecté', ' · signed in') : '')));
    c.append(h);
    if (v.ok) {                                                                 // barres côte à côte : tous modèles, puis chaque modèle limité à part
      const row = el('div', 'qrow');
      const cell = (pct, label, bar) => { const x = el('div', 'qcell'), t = el('div', 'qmodel'); t.append(el('b', null, Math.round(pct) + ' %'), el('span', null, label)); x.append(t, bar); return x; };
      if (v.models.length) { row.append(cell(v.pct, T('tous modèles', 'all models'), quotaBar(v))); for (const m of v.models) row.append(cell(m.pct, T('modèle ' + m.name, m.name + ' model'), quotaBar(m))); c.append(row); }
      else c.append(quotaBar(v));
    }
    const lines = [];
    if (!v.ok) lines.push([T('pas de mesure', 'no measurement'), v.status === 'pending' ? T('compte connecté, mesure en cours', 'signed-in account, measuring') : v.status || T('aucun relevé', 'no reading')]);
    if (v.expired) lines.push([T('remise', 'reset'), T('passée depuis le relevé — en attente d\'une nouvelle mesure', 'passed since the reading — waiting for a new measurement')]);
    else if (v.reset) lines.push([T('remise', 'reset'), T('dans ' + inFr(v.reset - Date.now()) + ' (' + atFr(v.reset) + ')', 'in ' + inFr(v.reset - Date.now()) + ' (' + atFr(v.reset) + ')')]);
    if (v.pace != null) lines.push([T('rythme', 'pace'), T(Math.round(v.elapsed) + ' % de la semaine écoulée · ' + (v.pace === 0 ? 'pile dans le rythme régulier' : pts(v.pace) + (v.pace > 0 ? ' au-dessus' : ' sous') + ' du rythme régulier'), Math.round(v.elapsed) + '% of the week elapsed · ' + (v.pace === 0 ? 'exactly on a steady pace' : pts(v.pace) + (v.pace > 0 ? ' above' : ' below') + ' a steady pace'))]);
    if (v.budgetPerDay != null) lines.push([T('budget', 'budget'), T(Math.round(v.budgetPerDay) + ' %/jour jusqu\'à la remise' + (v.recentPerDay != null ? ' · rythme des 30 dernières heures : ' + Math.round(v.recentPerDay) + ' %/jour' : ''), Math.round(v.budgetPerDay) + '%/day until the reset' + (v.recentPerDay != null ? ' · pace over the last 30 hours: ' + Math.round(v.recentPerDay) + '%/day' : ''))]);
    if (v.projected != null && !v.expired) lines.push([T('projection', 'projection'), T(Math.round(v.projected) + ' % à la remise' + (v.fullAt ? ' — 100 % atteint ' + atFr(v.fullAt) + ' (dans ' + inFr(v.fullAt - Date.now()) + ')' : ''), Math.round(v.projected) + '% at the reset' + (v.fullAt ? ' — 100% reached ' + atFr(v.fullAt) + ' (in ' + inFr(v.fullAt - Date.now()) + ')' : ''))]);
    if (v.fiveHour) lines.push([T('fenêtre 5 h', '5 h window'), Math.round(v.fiveHour.pct) + ' %' + (v.fiveHour.reset ? T(' · remise ', ' · reset ') + atFr(v.fiveHour.reset) : '')]);
    if (v.age != null) lines.push([T('relevé', 'reading'), T('il y a ' + ago(v.age), ago(v.age) + ' ago') + (v.from ? T(' · sur ' + v.from, ' · on ' + v.from) : '') + (v.status && v.status !== 'ok' ? T(' · dernière tentative : ', ' · last attempt: ') + v.status : '') + (v.stale && !v.expired && v.status === 'ok' ? T(' — le collecteur du lanceur tourne-t-il ?', ' — is the launcher collector running?') : '')]);
    const dl = el('dl'); for (const [k, x] of lines) dl.append(el('dt', null, k), el('dd', null, x)); c.append(dl);
    if (canWrite && known && !v.active && ACCOUNT_RX.test(v.alias)) {   // un autre compte déjà mesuré : y passer
      const act = el('div', 'actions'), b = el('button', null, T('Passer sur ce compte…', 'Switch to this account…')); b.type = 'button';
      b.title = accountTip(v.alias); b.onclick = () => void accountLogin(v.alias); act.append(b); c.append(act);
    }
    (v.active || !split ? box : others).append(c);
  }
  return wrap;
}
// ── Changer de compte Claude ──
// La connexion est celle de Claude Code lui-même (`claude auth login`, dans un onglet de terminal de CE poste — serveur :
// /api/account/login) : la page la demande, ne lit aucun jeton, puis guette le compte connecté dans l'état
// (data.account). accountSwitch est PURE (testée : server/test/page-pure.test.ts) : (compte vu au tour d'avant, compte
// de l'état, heure de la demande faite depuis cette fenêtre, maintenant) → null tant que le compte n'a pas changé, sinon
// { email, restart } ; `restart` : la bascule a été demandée d'ici il y a moins d'un quart d'heure — c'est à cette
// fenêtre de proposer la relance des sessions, pas à toutes celles qui sont ouvertes.
// SUGGESTION DE BASCULE : le compte connecté a franchi un seuil (semaine en alerte, pleine avant la remise, ou un modèle
// presque épuisé) et un AUTRE compte déjà mesuré a de la marge — sa remise est passée depuis son relevé, ou il est sans
// alerte et au moins 20 points sous le compte connecté. Seul le compte connecté est mesuré ici : le relevé de l'autre date
// de sa dernière connexion, ou du dernier relevé d'un poste où il est connecté (quotaWithPeers, `age`). Le moins consommé l'emporte.
// switchHint est PURE (testée) : (relevés [quotaView]) → null ou { to, pct, expired, age }.
function switchHint(vs) {
  const act = (vs || []).find(v => v.active && v.ok && !v.expired); if (!act) return null;
  if (act.level !== 'ask' && act.level !== 'waiting' && !(act.models || []).some(m => m.level === 'waiting')) return null;
  const est = v => v.expired ? 0 : v.pct;
  const best = vs.filter(v => !v.active && v.ok && /^[^\s@]+@[^\s@]+$/.test(v.alias)
    && (v.expired || (v.level === 'busy' && !(v.models || []).some(m => m.level !== 'busy') && v.pct <= act.pct - 20))).sort((a, b) => est(a) - est(b))[0];
  return best ? { to: best.alias, pct: best.pct, expired: !!best.expired, age: best.age } : null;
}
const switchHintNow = () => switchHint(quotas());
const switchText = h => '↔ ' + h.to.split('@')[0] + T(' : ', ': ') + (h.expired ? T('remise passée', 'reset passed') : Math.round(h.pct) + ' %');
const switchTip = h => T('Le compte connecté approche de sa limite ; ' + h.to + (h.expired ? ' a passé sa remise depuis son dernier relevé (' + Math.round(h.pct) + ' % alors)' : ' en était à ' + Math.round(h.pct) + ' %') + (h.age != null ? ', relevé il y a ' + ago(h.age) : '') + '. Seul le compte connecté est mesuré ici : ce chiffre vient de sa dernière connexion ici ou d\'un autre poste où il est connecté.',
  'The signed-in account is close to its limit; ' + h.to + (h.expired ? ' has passed its reset since its last reading (' + Math.round(h.pct) + '% then)' : ' was at ' + Math.round(h.pct) + '%') + (h.age != null ? ', read ' + ago(h.age) + ' ago' : '') + '. Only the signed-in account is measured here: this figure comes from its last sign-in here or from another machine where it is signed in.')
  + (canWrite && !REMOTE ? T('\nClic : passer sur ce compte (claude auth login, à valider dans le navigateur).', '\nClick: switch to that account (claude auth login, to confirm in the browser).') : '');
const ACCOUNT_RX = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
function accountSwitch(prev, cur, askedAt, now) {
  if (!prev || !cur || !cur.uuid || prev === cur.uuid) return null;
  return { email: cur.email || '', restart: !!askedAt && now - askedAt < 15 * 60000 };
}
const accountTip = email => REMOTE ? T('Lance « claude auth login' + (email ? ' --email ' + email : '') + ' » sur le poste et t’en donne le lien : tu te connectes dans CE navigateur' + (email ? ', sur ce compte' : '') + ', puis tu colles ici le code affiché. Sessions Desk ne garde ni le code ni aucun jeton. Une fois le compte changé, la page propose de relancer les sessions inactives.',
  'Runs "claude auth login' + (email ? ' --email ' + email : '') + '" on the machine and hands you its link: you sign in in THIS browser' + (email ? ', on that account' : '') + ', then paste the code shown here. Sessions Desk keeps neither the code nor any token. Once the account has changed, the page offers to restart the idle sessions.')
  : T('Ouvre un onglet de terminal sur « claude auth login' + (email ? ' --email ' + email : '') + ' » : la connexion se valide dans le navigateur' + (email ? ', sur ce compte' : ', où tu choisis le compte') + '. Sessions Desk ne lit aucun jeton. Une fois le compte changé, la page propose de relancer les sessions inactives : une session garde l’ancien compte tant qu’elle n’a pas redémarré.',
  'Opens a terminal tab on "claude auth login' + (email ? ' --email ' + email : '') + '": the sign-in is confirmed in the browser' + (email ? ', on that account' : ', where you pick the account') + '. Sessions Desk reads no token. Once the account has changed, the page offers to restart the idle sessions: a session keeps the former account until it restarts.');
let acctSeen = null, acctAsked = 0;
async function accountLogin(email) {
  if (!canWrite) return;
  if (REMOTE) return remoteLogin(email);
  try {
    const r = await post('/api/account/login' + (email ? '?email=' + encodeURIComponent(email) : ''));
    if (r.error) return say(r.error);
    acctAsked = Date.now(); say(T('terminal ouvert sur la connexion de Claude Code : à valider dans le navigateur', 'terminal opened on Claude Code’s sign-in: confirm it in the browser'));
  } catch { say(T('échec de la demande', 'request failed')); }
}
// À chaque état reçu : le compte connecté a-t-il changé ? On le dit, et la fenêtre qui a demandé la bascule propose la relance.
function accountTick() {
  const cur = data && data.account, sw = accountSwitch(acctSeen, cur, acctAsked, Date.now());
  if (cur && cur.uuid) acctSeen = cur.uuid;
  if (!sw) return;
  const who = sw.email || T('nouveau compte', 'new account');
  say(T('compte Claude connecté : ', 'Claude account signed in: ') + who);
  if (!sw.restart) return;
  acctAsked = 0;
  if (!canWrite) return;
  const all = allItems();   // inactives tout de suite, celles au travail à la fin de leur tour : une seule question
  if (restartPlan(all).go.length || laterPlan(all, data.relaunchLater).length) void restartMany({ lead: T('Compte connecté : ' + who + '. ', 'Signed-in account: ' + who + '. '), later: true });
}
// À DISTANCE, pas de terminal à ouvrir sous tes yeux : le serveur lance lui-même la commande (/api/account/remote-*,
// server/src/account-login.ts) et rend son lien ; on se connecte dans CE navigateur, puis on colle ici le code que la
// page d'Anthropic affiche. loginStep est PURE (testée) : état du serveur → ce que montre la boîte.
function loginStep(v) {
  const s = v && v.state;
  if (s === 'starting') return { text: T('Lancement de la connexion sur le poste…', 'Starting the sign-in on the machine…'), link: '', input: false, end: false };
  if (s === 'code') return { text: T('1. Ouvre la page de connexion et connecte-toi' + (v.email ? ' (' + v.email + ')' : '') + '.\n2. Copie le code qu’elle affiche et colle-le ci-dessous.', '1. Open the sign-in page and sign in' + (v.email ? ' (' + v.email + ')' : '') + '.\n2. Copy the code it shows and paste it below.'), link: v.url || '', input: true, end: false };
  if (s === 'checking') return { text: T('Vérification du code…', 'Checking the code…'), link: '', input: false, end: false };
  if (s === 'done') return { text: T('Connexion réussie.', 'Signed in.'), link: '', input: false, end: true };
  if (s === 'failed') return { text: T('Échec : ', 'Failed: ') + (v.error || T('raison inconnue', 'unknown reason')), link: '', input: false, end: true };
  return { text: T('Connexion abandonnée.', 'Sign-in abandoned.'), link: '', input: false, end: true };
}
async function remoteLogin(email) {
  let r;
  try { r = await post('/api/account/remote-login' + (email ? '?email=' + encodeURIComponent(email) : '')); } catch { return say(T('échec de la demande', 'request failed')); }
  if (r.error) return say(r.error);
  acctAsked = Date.now();
  const d = el('dialog', 'askdlg logindlg'), q = el('div', 'askq', T('Changer de compte Claude', 'Switch the Claude account')), msg = el('div', 'askbody');
  const a = el('a', null, T('Ouvrir la page de connexion ↗', 'Open the sign-in page ↗')); a.target = '_blank'; a.rel = 'noopener noreferrer';
  const inp = el('input'); inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.placeholder = T('code de connexion', 'sign-in code');
  const ok = el('button', 'primary', T('Valider le code', 'Submit the code')), no = el('button', '', T('Annuler', 'Cancel'));
  const btns = el('div', 'askbtns'); btns.append(no, ok); d.append(q, msg, a, inp, btns);
  let open = true, last = '';
  const show = v => {
    const st = loginStep(v), sig = JSON.stringify(st); if (sig === last) return; last = sig;
    msg.textContent = st.text; a.hidden = !st.link; if (st.link) a.href = st.link;
    inp.hidden = ok.hidden = !st.input; no.textContent = st.end ? T('Fermer', 'Close') : T('Annuler', 'Cancel');
    if (st.input) inp.focus();
    if (st.end && v && v.state === 'done') say(T('compte Claude changé sur le poste', 'Claude account switched on the machine'));
  };
  const close = () => { if (!open) return; open = false; if (d.open) d.close(); d.remove(); if (last && !JSON.parse(last).end) void post('/api/account/remote-cancel').catch(() => {}); };
  no.onclick = close; d.addEventListener('cancel', e => { e.preventDefault(); close(); });
  const send = async () => {
    const code = inp.value.trim(); if (!code) return;
    try {
      const x = await (await fetch('/api/account/remote-code', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ code }) })).json();
      if (x.error) return say(x.error);
      inp.value = '';
    } catch { say(T('échec de la demande', 'request failed')); }
  };
  ok.onclick = () => void send(); inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); void send(); } });
  document.body.append(d); d.showModal(); show({ state: 'starting' });
  while (open) {
    try { const v = await (await fetch('/api/account/remote-state', { cache:'no-store' })).json(); if (open) show(v); if (loginStep(v).end) break; } catch { /* serveur injoignable : on réessaie */ }
    await new Promise(res => setTimeout(res, 1500));
  }
}
// Ligne « compte connecté » de la vue d'ensemble, sous les cartes de quota (ou seule, module « quota » éteint).
function accountPanel() {
  if (!canWrite) return null;
  const a = data && data.account, wrap = el('div', 'acct'), act = el('div', 'actions');
  const b = el('button', null, a ? T('Changer de compte…', 'Switch account…') : T('Se connecter…', 'Sign in…')); b.type = 'button';
  b.title = accountTip(''); b.onclick = () => void accountLogin(''); act.append(b);
  wrap.append(el('div', 'empty', a ? T('Compte connecté : ', 'Signed-in account: ') + (a.email || a.uuid.slice(0, 8)) : T('Aucun compte Claude connecté sur ce poste', 'No Claude account signed in on this machine')), act);
  return wrap;
}
// « shell » (tour fini, commande en arrière-plan) : si son dernier message te pose une question, c'est à toi ;
// sinon elle attend sa commande et reprendra seule.
// « Attend ta décision ? » : l'heuristique OU le petit modèle (askVerdict, rendu par le serveur quelques secondes après la
// fin du tour, asks-judge.ts). L'heuristique se trompe rarement quand elle dit oui ; le modèle rattrape les formes qu'elle
// ne connaît pas (« when you give the go », « je peux regarder… », un essai à faire).
const asksOf = it => asks(it.reply) || !!(it.askVerdict && it.askVerdict.v);
// PROPOSITION MONTRÉE pour une session : celle de Claude Code si l'écran en porte une (`screen`), sinon la PROPOSITION DE
// REPLI du petit modèle (askVerdict.reply : la réponse la plus probable, seulement quand la session t'attend). Claude
// Code n'en génère pas quand son terminal n'a pas le focus à la fin du tour — le cas courant quand on travaille d'ici.
// `guessed` change la marque (💭 au lieu de 💡) et l'envoi : texte tapé, rien à revérifier à l'écran. Pure.
function suggestionOf(it, screen) {
  if (screen) return { text: screen, guessed: false };
  const v = it && it.askVerdict;
  return v && v.v && v.reply ? { text: v.reply, guessed: true } : null;
}
// ÉTAPES (it.steps, steps.ts côté serveur) : la liste numérotée de Claude dont un prompt ou la proposition cite un numéro.
// Ce que vise la proposition `text` : l'intitulé de l'étape (« continue avec la 2 » → celui du point 2), numéroté quand
// elle en cite plusieurs ; '' si la liste ne porte pas sur cette proposition. Pure (testée : server/test/steps-page.test.ts).
function stepHint(steps, text) {
  if (!steps || !Array.isArray(steps.cur) || !Array.isArray(steps.items) || !text || steps.for !== text) return '';
  const hit = steps.cur.map(n => steps.items.find(s => s && s.n === n)).filter(Boolean);
  return hit.map(s => (hit.length > 1 ? s.n + '. ' : '') + s.text).join(' · ');
}
// Les étapes qu'a lancées le prompt daté `at` (date ISO du message dans la conversation). Pure (testée).
function stepsLaunched(steps, at) {
  const t = at ? Date.parse(at) : NaN; if (!steps || !Array.isArray(steps.items) || !Number.isFinite(t)) return [];
  return steps.items.filter(s => s && s.at === t);
}
// Lignes du bloc « Étapes » : `state` vaut 'done' (lancée par un prompt), 'cur' (visée par la proposition en cours) ou ''.
// Pure (testée).
function planRows(steps) {
  if (!steps || !Array.isArray(steps.items)) return [];
  const cur = Array.isArray(steps.cur) ? steps.cur : [];
  return steps.items.filter(s => s && typeof s.text === 'string').map(s => ({ n: s.n, text: s.text, at: s.at || null, state: cur.includes(s.n) ? 'cur' : s.at ? 'done' : '' }));
}
// « → intitulé » à la suite d'une proposition ; null quand elle ne cite aucune étape.
function stepRef(it, text) {
  const h = stepHint(it && it.steps, text); if (!h) return null;
  const x = el('span', 'sref', '→ ' + h); x.title = T('L’étape que vise cette proposition, dans la liste numérotée de Claude : ', 'The step this suggestion points to, in Claude’s numbered list: ') + h; return x;
}
const GUESS_TIP = () => T('Réponse probable, devinée par le petit modèle à partir de la fin du message : Claude Code n’a rien proposé (terminal sans focus à la fin du tour, quota, cache froid…)', 'Likely reply, guessed by the small model from the end of the message: Claude Code suggested nothing (terminal unfocused at the end of the turn, quota, cold cache…)');
const stateOf = it => it.kind === 'closed' ? 'closed' : it.kind === 'pass' ? 'auto:' + it.auto.id : it.kind === 'run' && it.cards && it.cards.length && !it.run.running ? 'ask' : it.kind === 'run' || it.headless ? 'auto' : it.status === 'idle' ? (it.done ? (asksOf(it) ? 'ask' : 'done') : 'idle')
  : it.status === 'shell' ? (asksOf(it) ? 'ask' : 'shell') : (LABEL[it.status] ? it.status : 'idle');
function prTags(it) {
  const p = it.prInfo; if (!p || !it.pr) return [];
  const out = [p.state === 'MERGED' ? el('span', 'tag merged', T('mergée', 'merged')) : p.state === 'CLOSED' ? el('span', 'tag closedpr', T('fermée sans merge', 'closed without merge')) : el('span', 'tag ' + (p.draft ? 'draft' : 'open'), p.draft ? T('brouillon', 'draft') : T('ouverte', 'open'))];
  if (p.state === 'OPEN' && p.checks) out.push(el('span', 'tag ' + p.checks, p.checks === 'ok' ? T('CI verte', 'CI green') : p.checks === 'ko' ? T('CI rouge', 'CI red') : T('CI en cours', 'CI running')));
  return out;
}

// ── Sessions des AUTRES POSTES du propriétaire (clé `peers` de config.json, `data.peers` dans l'état) ──
// Elles entrent dans la même liste, sous le genre « peer » et non « open » : tout ce qui agit sur le poste d'ici par
// numéro de process (fermer, relancer, envoi groupé, onglet) teste « open » et les ignore donc d'office — un pid d'un
// autre poste peut être celui d'une session d'ici. Ce qui leur est permis est nommé une à une : lire l'écran et la
// conversation, répondre, répondre à un dialogue. PURES (testées).
const isLive = it => !!it && (it.kind === 'open' || it.kind === 'peer');
// Chemin à appeler pour cette session : le relais du serveur quand elle vit sur un autre poste.
const sx = (it, path) => it && it.machine ? '/api/peer/' + encodeURIComponent(it.machine) + path.slice(4) : path;
/** Clé du menu « / » : le pid, précédé du poste quand ce n'est pas celui-ci. */
const cmdKey = it => !it ? '' : it.machine ? it.machine + ':' + it.pid : it.pid;
function peerItems(peers, localIds) {
  const out = [];
  for (const p of peers || []) if (p && p.ok) for (const s of p.sessions || []) if (s && s.sessionId && !localIds.has(s.sessionId)) out.push({ ...s, kind:'peer', machine: p.name, key: s.sessionId, since: s.statusSince });
  return out;
}
/** Postes configurés qui ne répondent pas : une ligne chacun en tête de liste. */
/** Page du poste qui porte la session (pour ce qui ne se fait que là-bas) ; null si l'adresse de ce poste est inconnue. */
function peerPage(selfUrl, it) {
  const m = /^https:\/\/[^./]+\.([^/]+)$/.exec(selfUrl || '');
  return m && it && it.machine ? 'https://' + it.machine + '.' + m[1] + '/?sel=' + encodeURIComponent(it.sessionId) : null;
}
// Page d'un autre poste (sa liste), ou '' : identité Tailscale de ce poste inconnue. PURE (testée).
function peerHome(selfUrl, name) {
  const m = /^https:\/\/[^./]+\.([^/]+)$/.exec(selfUrl || '');
  return m && name ? 'https://' + name + '.' + m[1] + '/' : '';
}
// « Nouvelle session » : les autres postes où lancer — ceux qui répondent. PURE (testée).
function newHosts(peers) {
  return (peers || []).filter(p => p && p.ok && p.name).map(p => p.name);
}
// Liste « Poste » de « Nouvelle session » : ce que le compte connecté sur un poste a consommé de sa semaine, pour
// choisir où lancer. `qs` : relevés bruts du poste (`quota` de l'état, d'ici ou d'un pair). Compte connecté d'abord ;
// relevé absent ou d'avant la remise : rien. Plusieurs comptes connectés : le plus consommé. PURE (testée).
function hostQuota(qs, now) {
  const all = (qs || []).filter(q => q && typeof q === 'object'), act = all.some(q => q.active) ? all.filter(q => q.active) : all;
  const pcts = act.filter(q => typeof q.weeklyPct === 'number' && !(q.weeklyResetsAt && q.weeklyResetsAt <= now)).map(q => q.weeklyPct);
  return pcts.length ? Math.round(Math.max(...pcts)) + T(' % de la semaine', '% of the week') : '';
}
// Libellé d'un poste dans cette liste : son nom, puis sa consommation — ou le fait qu'elle n'y est pas relevée, pour
// qu'un poste sans chiffre ne passe pas pour un poste sans consommation. PURE (testée).
function hostLabel(name, quota) {
  return name + '  —  ' + (quota || T('quota non relevé', 'quota not read'));
}
// Ce qui part à /api/new : sur un autre poste, ni dérivation ni brouillon — la session source et le brouillon vivent
// sur ce poste-ci. PURE (testée).
function newBody(host, f) {
  return host ? { cwd: f.cwd, prompt: f.prompt, model: f.model, branch: f.branch, tags: f.tags } : f;
}
// Pièces jointes d'une session lancée sur un autre poste : le serveur les y a recopiées (/api/peer/<poste>/attach), le
// message cite leur chemin LÀ-BAS. `files` : [{ from: chemin d'ici, to: chemin chez le pair }]. PURE (testée).
function farRefs(refs, files) {
  let s = refs;
  for (const f of files || []) if (f && f.from && f.to) s = s.split('"' + f.from + '"').join('"' + f.to + '"');
  return s;
}

// Ce que la page lit pour une session : l'état d'ici, ou ce que le serveur garde de l'état de SON poste (`host` du
// pair, serveur : peers.ts — quota, signes vitaux, version, tables par session). Poste pas lu : rien. PURE (testée).
function hostOf(it, d) {
  if (!it || !it.machine) return d || {};
  const p = ((d && d.peers) || []).find(p => p && p.name === it.machine);
  return (p && p.host) || {};
}
// Le poste d'une session d'ailleurs, dans sa fiche : le quota du compte connecté LÀ-BAS (c'est lui qu'elle consomme,
// pas celui du bandeau), ce qui y franchit un seuil, puis ses signes vitaux et sa version. hostRows est PURE (testée) :
// (quotas du poste [quotaView + uuid, plan, resetIn], mode dégradé, signes vitaux [vitalsView], version là-bas,
// version d'ici, comptes connectés ici) → { parts: [{ text, level, tip }], sub: [texte] } ; `level` vide : texte simple.
function hostRows(qs, sm, vit, ver, here, mine) {
  const parts = [], sub = [], tag = l => l === 'waiting' ? 'ko' : l === 'ask' ? 'pending' : 'ok';
  const all = qs || [], act = all.some(v => v.active) ? all.filter(v => v.active) : all;
  for (const v of act) {
    const same = (mine || []).includes(v.uuid || v.alias);
    parts.push({ text: T('compte ', 'account ') + (v.alias.split('@')[0] || '?') + (v.plan ? ' · ' + v.plan : ''), level: '',
      tip: v.alias + (same ? T(' — le compte connecté sur ce poste-ci aussi : même quota', ' — also the account signed in on this machine: same quota') : (mine || []).length ? T(' — un autre compte que celui de ce poste-ci : son quota est à part', ' — another account than this machine’s: its quota is separate') : '') });
    if (!v.ok) { parts.push({ text: T('quota pas encore mesuré', 'quota not measured yet'), level: 'pending', tip: v.status || '' }); continue; }
    parts.push({ text: Math.round(v.pct) + T(' % semaine', '% week'), level: v.expired ? 'draft' : tag(v.level), tip: v.expired ? T('Relevé d’avant la remise du quota', 'Reading from before the quota reset') : T('Quota hebdomadaire du compte connecté sur ce poste', 'Weekly quota of the account signed in on that machine') });
    for (const m of v.models || []) parts.push({ text: Math.round(m.pct) + ' % ' + m.name, level: tag(m.level), tip: T('Quota hebdomadaire propre au modèle ', 'Weekly quota of the model ') + m.name });
    if (v.fiveHour) parts.push({ text: Math.round(v.fiveHour.pct) + T(' % sur 5 h', '% over 5 h'), level: tag(v.fiveHour.pct >= 90 ? 'waiting' : v.fiveHour.pct >= 75 ? 'ask' : ''), tip: T('Fenêtre de 5 heures', '5-hour window') });
    if (v.resetIn) parts.push({ text: '↻ ' + v.resetIn, level: v.fullAt ? 'pending' : '', tip: v.fullAt ? T('Quota plein avant la remise', 'Quota full before the reset') : T('Remise du quota', 'Quota reset') });
    if (v.stale && !v.expired) parts.push({ text: T('relevé ancien', 'old reading'), level: 'draft', tip: T('Relevé de plus de 30 minutes, ou dernière tentative en échec', 'Reading older than 30 minutes, or last attempt failed') });
  }
  if (!act.length) sub.push(T('quota non relevé sur ce poste', 'quota not read on that machine'));
  if (sm) parts.push({ text: T('💡 mode dégradé', '💡 degraded mode'), level: tag(sm.level), tip: sm.tip });
  for (const c of (vit && vit.cells) || []) {
    if (c.level === 'ask' || c.level === 'waiting') parts.push({ text: c.big + ' ' + c.label, level: tag(c.level), tip: c.tip });
    else sub.push(c.big + ' ' + c.label);
  }
  if (vit && vit.stale) sub.push(T('signes vitaux anciens', 'old vitals'));
  if (ver) sub.push('Sessions Desk v' + ver + (here && here !== ver ? T(' (ici v' + here + ')', ' (here v' + here + ')') : ''));
  return { parts, sub };
}
// Relevés de quota d'un poste prêts pour hostRows : quotaView, plus le compte, l'offre et le délai avant la remise.
const hostQuotas = (h, now) => ((h && h.quota) || []).map(q => { const v = quotaView(q, now); return { ...v, uuid: q.uuid || '', plan: q.plan ? PLAN_FR(q.plan) : '', resetIn: v.reset && !v.expired ? leftFr(v.reset - now) : '' }; });
function hostBlock(it) {
  const h = hostOf(it, data), now = Date.now();
  const qs = hostQuotas(h, now);
  const vit = vitalsView(h.vitals, h.vitalsLevels, now);
  const r = hostRows(qs, suggestionMode(h.quota, h.promptSuggestion, now), vit, h.server && h.server.version, data.server && data.server.version, ((data && data.quota) || []).filter(q => q.active).map(q => q.uuid || q.alias));
  const box = el('div', 'gitbox hostbox'), line = el('div', 'gl');
  const w = el('span', 'gw', '🖧 ' + it.machine); w.title = T('Le poste qui porte cette session : son compte, son quota, son état', 'The machine that runs this session: its account, its quota, its state'); line.append(w);
  for (const p of r.parts) { const x = p.level ? el('span', 'tag ' + p.level, p.text) : el('span', null, ' · ' + p.text); if (p.tip) x.title = p.tip; line.append(x); }
  box.append(line);
  if (r.sub.length) { const l2 = el('div', 'gl gl2', r.sub.join(' · ')); if (vit) l2.title = vit.tip; box.append(l2); }
  return box;
}

// ── Postes (🖧, ?view=hosts, touche o) : ce poste et les autres postes du propriétaire (`peers`) sur un seul écran —
// joignable ou non, sessions par état, quota du compte connecté là-bas, signes vitaux, version. Tout vient de l'état
// déjà lu (`data.peers`, serveur : peers.ts) : aucune route, rien ne se commande d'ici. Un poste qui ne répond pas
// montre son DERNIER relevé réussi (`last` : le poste et le nombre de ses sessions), dit comme tel.
// hostsView est PURE (testée par server/test/hosts-page.test.ts) : (postes [{ name, self, ok, error, since,
// states: [état de chaque session], last: { at, n } | null, version }], maintenant) → { rows, total }. Une ligne :
// { name, self, level, status, tip, n, counts: [{ state, n }], old (date du dernier relevé montré, 0 : en direct),
// oldText, version, differs (autre version que ce poste) } ; `total` ne compte que ce qui est lu en direct.
const HOST_STATES = ['waiting', 'ask', 'done', 'teams', 'busy', 'shell', 'idle', 'auto'];
function hostsView(ms, now) {
  const dur = t => { const m = Math.max(0, Math.round(t / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + T(' j', ' d'); };
  const rank = st => { const i = HOST_STATES.indexOf(st); return i < 0 ? HOST_STATES.length : i; };
  const tally = states => { const by = new Map(); for (const st of states || []) by.set(st, (by.get(st) || 0) + 1);
    return [...by].map(([state, n]) => ({ state, n })).sort((a, b) => rank(a.state) - rank(b.state)); };
  const here = ((ms || []).find(m => m && m.self) || {}).version || '', rows = [], all = [];
  for (const m of ms || []) {
    if (!m || (!m.name && !m.self)) continue;
    const live = !!(m.self || m.ok), down = !live && !!m.error, last = !live && m.last && m.last.at ? m.last : null;
    const r = { name: m.name || '', self: !!m.self, level: live ? 'busy' : down ? 'ask' : 'idle', status: '', tip: '', n: live ? (m.states || []).length : last ? last.n || 0 : 0,
      counts: live ? tally(m.states) : [], old: last ? last.at : 0, oldText: '', version: m.version || '', differs: !!(m.version && here && m.version !== here) };
    if (m.self) { r.status = T('ce poste', 'this machine'); r.tip = T('Le poste dont tu lis la page', 'The machine whose page you are reading'); }
    else if (m.ok) { r.status = T('joignable', 'reachable'); r.tip = T('Lu à l’instant : ses sessions sont dans la liste', 'Just read: its sessions are in the list'); }
    else if (down) {
      r.status = T('injoignable', 'unreachable') + (m.since ? T(' depuis ', ' for ') + dur(now - m.since) : '');
      r.tip = m.error + '\n' + T('Éteint ou en veille : c’est attendu. Ses sessions reviennent dans la liste dès qu’il répond.', 'Powered off or asleep: that is expected. Its sessions come back in the list as soon as it answers.');
    } else { r.status = T('pas encore lu', 'not read yet'); r.tip = T('Lecture en cours', 'Reading in progress'); }
    if (last) r.oldText = T('relevé il y a ', 'read ') + dur(now - last.at) + T('', ' ago');
    else if (down) r.oldText = T('jamais lu', 'never read');
    if (live) all.push(...(m.states || []));
    rows.push(r);
  }
  rows.sort((a, b) => Number(b.self) - Number(a.self));
  const counts = tally(all), sum = list => counts.filter(c => list.includes(c.state)).reduce((n, c) => n + c.n, 0);
  return { rows, total: { machines: rows.length, up: rows.filter(r => r.level === 'busy').length, n: all.length, counts,
    todo: sum(['waiting', 'ask', 'done']), work: sum(['busy', 'shell']), idle: sum(['idle', 'teams']) } };
}
let hostsMode = false;
const hostsOff = () => !(data && Array.isArray(data.peers) && data.peers.length);
// Nom de ce poste sur le tailnet (relais), sinon celui de l'adresse quand la page est lue à distance ; '' : inconnu.
const selfHostName = () => { const m = /^https:\/\/([^./]+)\./.exec((data && data.server && data.server.relay && data.server.relay.url) || ''); return m ? m[1].toLowerCase() : remoteHost(location.hostname).split('.')[0]; };
function openHosts() { findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); hostsMode = true; setPane(true);
  renderList(); renderDetail(true); }
function closeHosts() { hostsMode = false; setPane(false); renderDetail(true); }
// Ce que l'écran lit de l'état : une entrée par poste, celui-ci d'abord, avec le poste (`host`) dont viennent quota,
// signes vitaux et version — l'état d'ici, celui du pair, ou son dernier relevé quand il ne répond pas.
function hostsNow() {
  if (!data) return [];
  const live = allItems().filter(it => isLive(it) && !it.headless), of = name => live.filter(it => (it.machine || '') === name).map(it => it.state);
  const out = [{ name: selfHostName(), self: true, ok: true, states: of(''), last: null, version: (data.server && data.server.version) || '',
    host: { quota: data.quota, promptSuggestion: data.promptSuggestion, vitals: data.vitals, vitalsLevels: ui().vitals } }];
  for (const p of data.peers || []) {
    if (!p || !p.name) continue;
    const host = p.ok ? p.host || {} : (p.last && p.last.host) || {};
    out.push({ name: p.name, self: false, ok: !!p.ok, error: p.error, since: p.since, states: p.ok ? of(p.name) : [], last: p.ok ? null : p.last || null, version: (host.server && host.server.version) || '', host });
  }
  return out;
}
function renderHosts(force) {
  const main = $('main'), now = Date.now(), ms = hostsNow(), V = hostsView(ms, now);
  const mine = ((data && data.quota) || []).filter(q => q.active).map(q => q.uuid || q.alias), home = data && data.server && data.server.relay && data.server.relay.url;
  // Ce qui est dessiné par poste : quota (hostRows, sans signes vitaux ni version : ils ont leur ligne) et signes vitaux.
  const drawn = V.rows.map(r => { const m = ms.find(x => x.self === r.self && (x.name || '') === r.name), h = (m && m.host) || {};
    return { r, q: hostRows(hostQuotas(h, now), r.old ? null : suggestionMode(h.quota, h.promptSuggestion, now), null, null, null, r.self ? [] : mine), vit: vitalsView(h.vitals, h.vitalsLevels, now) }; });
  const sig = JSON.stringify([V, drawn.map(d => [d.q, d.vit && [d.vit.cells.map(c => [c.key, c.big, c.level]), d.vit.stale]]), home || '', !!data, canWrite]);
  if (detailKey === '__hosts__' && !force && main.dataset.hosts === sig) return;
  detailKey = '__hosts__'; main.dataset.hosts = sig;
  const keepScroll = main.scrollTop; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Postes', 'Machines')));
  if (!data) { main.append(el('div', 'meta', T('chargement…', 'loading…'))); return; }
  main.append(el('div', 'meta', T('Ce poste et tes autres postes (clé « peers » de la configuration), lus toutes les 2 s tant que la page est ouverte. Tout se lit d’ici, rien ne s’y commande.', 'This machine and your other ones ("peers" key of the configuration), read every 2 s while the page is open. Everything is read from here, nothing is commanded.')));
  const tiles = el('div', 'tiles'), t = V.total;
  for (const [lv, big, txt, tip] of [[t.up === t.machines ? 'busy' : 'ask', t.up + ' / ' + t.machines, T('postes joignables', 'machines reachable'), T('Ce poste compris', 'This machine included')],
    ['waiting', t.todo, T('sessions à traiter', 'sessions to handle'), T('Bloquées sur une question, en attente de ta décision, ou terminées à relire — sur les postes joignables', 'Waiting on a question, for your decision, or done and to review — on the reachable machines')],
    ['busy', t.work, T('au travail', 'working'), ''], ['idle', t.idle, T('inactives', 'idle'), T('Inactives, ou en attente d’un retour Teams', 'Idle, or waiting for a Teams reply')]]) {
    const d = el('div', 'tile ' + lv); d.append(el('b', null, big), el('span', null, txt)); if (tip) d.title = tip; tiles.append(d);
  }
  main.append(tiles);
  if (hostsOff()) main.append(el('div', 'empty hostnone', T('Aucun autre poste configuré : nomme tes autres postes dans la clé « peers » de config.json (README, « Several machines »).', 'No other machine configured: name your other machines in the "peers" key of config.json (README, "Several machines").')));
  const box = el('div', 'notifs hosts');
  for (const { r, q, vit } of drawn) {
    const d = el('div', 'notif wtrow hostrow ' + (r.level === 'busy' ? 'up' : r.level) + (r.old ? ' old' : '')); d.style.cursor = 'default';   // « up » et non « busy » : la pastille d'une ligne « busy » tourne (une session au travail)
    const nt = el('span', 'nt'); nt.append((r.self ? '🖥 ' : '🖧 ') + (r.name || T('Ce poste', 'This machine')));
    const st = el('span', 'tag ' + (r.level === 'busy' ? 'ok' : r.level === 'ask' ? 'pending' : 'draft'), r.status); st.title = r.tip; nt.append(st);
    if (r.differs) { const x = el('span', 'tag pending', T('autre version', 'other version')); x.title = T('Ce poste-là ne fait pas tourner la même version de Sessions Desk que celui-ci : un poste plus ancien peut ne pas connaître une demande relayée.', 'That machine does not run the same Sessions Desk version as this one: an older machine may not know a relayed request.'); nt.append(x); }
    const nx = el('span', 'nx');
    // Sessions : par état, en direct ; ou le seul nombre du dernier relevé.
    const ls = el('div', 'hl hsess');
    if (r.old) ls.append(T(plural(r.n, 'session ouverte', 'sessions ouvertes') + ' au dernier relevé', plural(r.n, 'open session', 'open sessions') + ' at the last reading'));
    else if (r.level !== 'busy') ls.append(T('sessions inconnues', 'sessions unknown'));
    else if (!r.counts.length) ls.append(T('aucune session ouverte', 'no open session'));
    else for (const c of r.counts) { const s = el('span', 'hst ' + c.state); s.append(el('b', null, c.n), ' ' + (LABEL[c.state] || c.state)); ls.append(s); }
    nx.append(ls);
    // Quota du compte connecté là-bas.
    const lq = el('div', 'hl gitbox'), gl = el('div', 'gl');
    q.parts.forEach((p, i) => { const x = p.level ? el('span', 'tag ' + p.level, p.text) : el('span', null, (i ? ' · ' : '') + p.text); if (p.tip) x.title = p.tip; gl.append(x); });
    if (q.sub.length) gl.append((q.parts.length ? ' · ' : '') + q.sub.join(' · '));
    lq.append(gl); nx.append(lq);
    // Signes vitaux : toutes les cases, en couleur au-delà d'un seuil.
    if (vit) { const lv = el('div', 'hl hvit' + (vit.stale ? ' stale' : '')); lv.title = vit.tip + (vit.stale ? '\n\n' + T('Relevé ancien.', 'Old reading.') : '');
      for (const c of vit.cells) { const s = el('span', 'vcell ' + c.level); s.append(el('b', null, c.big), ' ' + c.label); lv.append(s); } nx.append(lv); }
    else if (r.level === 'busy') nx.append(el('div', 'hl', T('signes vitaux non relevés', 'vitals not read')));
    if (r.version) nx.append(el('div', 'hl', 'Sessions Desk v' + r.version));
    const acts = el('div', 'wtacts');
    if (!r.self && r.level === 'busy' && r.n) { const b = el('button', null, T('Voir ses sessions', 'Show its sessions')); b.type = 'button'; b.title = T('Filtrer la liste sur ce poste (poste:' + r.name + ')', 'Filter the list on this machine (poste:' + r.name + ')');
      b.onclick = () => { $('q').value = 'poste:' + r.name; closeHosts(); renderList(); }; acts.append(b); }
    const url = r.self ? '' : peerHome(home, r.name);
    if (url) { const a = el('a', null, T('Ouvrir sa page ↗', 'Open its page ↗')); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.title = T('Fermer, relancer, joindre un fichier : ce qui ne se fait que là-bas', 'Close, restart, attach a file: what is only done there'); acts.append(a); }
    if (acts.childNodes.length) nx.append(acts);
    d.append(el('span', 'dot'), el('span', 'when', r.oldText), nt, nx);
    box.append(d);
  }
  main.append(box);
  main.scrollTop = keepScroll;
}

function allItems() {
  if (!data) return [];
  const rg = runGroup();          // runs du lanceur : la session headless d'un run en cours est absorbée par lui
  const ag = autoGroup();         // passes des automates : idem pour la passe en cours
  const open = data.sessions.filter(s => !rg.absorbed.has(s.sessionId) && !ag.absorbed.has(s.sessionId)).map(s => ({ ...s, kind:'open', key:s.sessionId, since:s.statusSince }));
  const ids = new Set(data.sessions.map(s => s.sessionId));
  const runIds = new Set(rg.items.flatMap(it => it.runs || [it]).concat(ag.items).map(it => it.sessionId).filter(Boolean));     // un run « ↻ repris » n'est pas aussi une fermée
  const closed = closedData.closed.filter(c => !ids.has(c.sessionId) && !runIds.has(c.sessionId)).map(c => ({ ...c, kind:'closed', key:c.sessionId, since:c.lastActivity }));
  return open.concat(peerItems(data.peers, ids), closed, rg.items, ag.items).map(it => ({ ...it, state: teamsHeld(stateOf(it), teamsWaitsOf(it)) ? 'teams' : stateOf(it), fav: favs.has(it.key), hidden: it.kind === 'closed' && hiddenSet.has(it.key),
    hay: norm([it.title, it.name, it.pr ? '#' + it.pr + ' pr ' + it.pr : '', it.sessionId, it.cwd, it.reply, it.suggestion, it.outcome, it.run ? (it.runs || [it]).map(x => x.run.phase + ' ' + (x.run.detail || '')).join(' ') : '', it.kind === 'pass' ? it.auto.label + ' ' + (it.pass ? it.pass.summary + ' ' + (PASS_FR[it.pass.status] || '') : T('en cours', 'running')) : '', (it.prompts || []).map(p => p.text).join(' '), tagHay(it), it.machine ? it.machine + ' poste:' + it.machine + ' machine:' + it.machine : ''].join(' ')) }))
    .map(it => owedIdle(it, isLive(it) && asksOf(it)) ? { ...it, owed: true } : it);
}
// RÉPONSE ATTENDUE d'une session INACTIVE : son dernier message te demande quelque chose (`asking` : asksOf), mais tu
// l'as déjà vue — elle a donc quitté « À traiter » sans que tu aies répondu. Elle reste « inactive » (rien d'autre ne
// change pour elle : fermeture, relance, envoi groupé) ; la liste la remonte en tête du groupe avec une pastille, et le
// filtre « etat:owed » ne montre qu'elles. PURE (testée : server/test/owed-page.test.ts).
function owedIdle(it, asking) {
  return !!it && (it.kind === 'open' || it.kind === 'peer') && it.state === 'idle' && !!asking;
}
// Ce que retient un filtre d'état : l'état de la ligne, ou « owed » — les inactives dont la réponse est attendue. PURE (testée).
function stateHit(it, st) {
  return st === 'owed' ? !!(it && it.owed) : !!it && it.state === st;
}
// Ordre du groupe « Inactives » avant tout autre critère : réponse attendue d'abord. PURE (testée).
function owedFirst(a, b) {
  return (b && b.owed ? 1 : 0) - (a && a.owed ? 1 : 0);
}

// ── Tags de l'étiqueteur ──
// Puces par axe sous la ligne ; clic = filtre « axe:valeur » ajouté à la recherche (« tag:valeur » cherche tous les axes).
const TAG_AXES = ['domaine', 'outil', 'fonction', 'origine', 'hd'];
const ORIGINE_FR = { 'lanceur-diag':T('lanceur · diagnostic', 'launcher · diagnosis'), 'lanceur-dev':T('lanceur · dev', 'launcher · dev'), 'lanceur-relecture':T('lanceur · relecture', 'launcher · code review'), 'lanceur-recette':T('lanceur · recette', 'launcher · testing'), 'lanceur-reprise':T('lanceur · reprise', 'launcher · rework'),  'lanceur-conflit':T('lanceur · conflit', 'launcher · conflict'), automate:T('automate', 'automation'), interactive:T('interactive', 'interactive') };
const tagSlug = v => norm(v).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const tagToken = t => t.axis + ':' + tagSlug(t.v);
const isTagToken = s => /^(domaine|outil|fonction|origine|hd|tag):/i.test(s);
const tagHay = it => (it.tags || []).map(t => tagToken(t) + ' tag:' + tagSlug(t.v)).join(' ');
// Un filtre de tag vaut la valeur EXACTE (« fonction:lanceur » ne prend pas « fonction:lanceur-priorite ») ; undefined :
// ce n'est pas un filtre de tag, la recherche texte s'applique.
// Filtre d'état posé par un clic sur une tuile de la vue d'ensemble (« etat:waiting », « state:waiting » en anglais) :
// il ne filtre que la liste et ne part jamais au serveur (voir scheduleFind).
const STATE_TOKEN = /^(etat|state):([a-z]+)$/;
const isStateToken = s => STATE_TOKEN.test(norm(s));
const isBareFilter = s => /^(domaine|outil|fonction|origine|hd|tag|etat|state|poste|machine):$/.test(norm(s));   // axe choisi, valeur pas encore tapée
const stateToken = st => T('etat:', 'state:') + st;
const tagMatch = (it, t) => isStateToken(t) ? stateHit(it, norm(t).match(STATE_TOKEN)[2]) :isTagToken(t) ? (' ' + tagHay(it) + ' ').includes(' ' + norm(t) + ' ') : undefined;
function tagChips(it, cls) {
  // L'origine « interactive » (la majorité) et les HD (déjà dans le titre) ne prennent pas de place dans la liste.
  const ts = (it.tags || []).filter(t => TAG_AXES.includes(t.axis) && (cls === 'dtags' || (t.axis !== 'hd' && !(t.axis === 'origine' && t.v === 'interactive'))))
    .sort((a, b) => TAG_AXES.indexOf(a.axis) - TAG_AXES.indexOf(b.axis));
  // Détail : on corrige à la main — × retire un tag, « + tag » en ajoute un ; le manuel gagne sur l'étiqueteur.
  const edit = cls === 'dtags' && canWrite && it.sessionId;
  if (!ts.length && !edit) return null;
  const box = el('span', cls);
  for (const t of ts) {
    const c = el('span', 'chip ' + t.axis + (t.src === 'manuel' ? ' man' : ''), t.axis === 'origine' ? ORIGINE_FR[t.v] || t.v : t.v);
    c.title = T(t.axis + ' : ' + t.v + (t.src ? '  (source : ' + t.src + ')' : '') + '\nclic : filtrer la liste sur « ' + tagToken(t) + ' »', t.axis + ': ' + t.v + (t.src ? '  (source: ' + t.src + ')' : '') + '\nclick: filter the list on "' + tagToken(t) + '"');
    c.onclick = e => { e.stopPropagation(); filterTag(t); };
    c.ondblclick = e => e.stopPropagation();
    if (edit && TAG_EDITABLE.includes(t.axis)) {
      const x = el('span', 'x', '×'); x.title = T('Retirer ce tag (gardé retiré même si l’étiqueteur le repropose)', 'Remove this tag (stays removed even if the tagger suggests it again)');
      x.onclick = e => { e.stopPropagation(); postTag(it, t.axis, t.v, false); };
      c.append(x);
    }
    box.append(c);
  }
  if (edit) {
    const add = el('span', 'chip add', '+ tag'); add.title = T('Ajouter un domaine, un outil ou une fonctionnalité', 'Add a domain, a tool or a feature');
    add.onclick = e => { e.stopPropagation(); openTagEdit(it, add); };
    box.append(add);
  }
  return box;
}

// ── Correction à la main : POST /api/tags {id, axis, v, on} ; listes fermées par /api/tag-vocab ──
const TAG_EDITABLE = ['domaine', 'outil', 'fonction'];
let tagVocab = null;
async function loadTagVocab() {
  if (!tagVocab) { try { tagVocab = await (await fetch('/api/tag-vocab', { cache:'no-store' })).json(); } catch { return { domaines:[], outils:[] }; } }
  return tagVocab;
}
async function postTag(it, axis, v, on) {
  if (!canWrite) return;
  try {
    const r = await fetch('/api/tags', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: it.sessionId, axis, v, on }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { say(j.error || T('correction refusée', 'change refused')); return false; }
    // Run du lanceur : sa vue est gardée par le serveur ; on y reporte la correction tout de suite.
    if (runData && Array.isArray(j.tags)) for (const r of runData.runs || []) if (r.sessionId === it.sessionId) r.tags = j.tags;
    say((on ? T('tag ajouté : ', 'tag added: ') : T('tag retiré : ', 'tag removed: ')) + axis + ' ' + v); tick(); return true;
  } catch { say(T('correction impossible', 'could not change the tag')); return false; }
}
/** Fenêtre flottante attachée au document (l'en-tête du détail est redessiné toutes les 2 s : elle doit lui survivre). */
async function openTagEdit(it, anchor) {
  document.querySelector('.tagpop')?.remove();
  const vocab = await loadTagVocab();
  const fonctions = (() => {             // fonctionnalités déjà portées par des sessions, les plus fréquentes d'abord
    const n = new Map(); for (const x of allItems()) for (const t of x.tags || []) if (t.axis === 'fonction') n.set(t.v, (n.get(t.v) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  })();
  const pop = el('div', 'tagpop'); const r = anchor.getBoundingClientRect();
  pop.style.left = '8px'; pop.style.top = zpx(r.bottom + 6) + 'px';
  const ax = el('select'); for (const a of TAG_EDITABLE) { const o = el('option', null, a); o.value = a; ax.append(o); }
  const inp = el('input'); inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('list', 'tagopts');
  const dl = el('datalist'); dl.id = 'tagopts';
  const fill = () => {
    dl.replaceChildren(); const list = ax.value === 'domaine' ? vocab.domaines : ax.value === 'outil' ? vocab.outils : fonctions;
    for (const v of list) { const o = el('option'); o.value = v; dl.append(o); }
    inp.placeholder = ax.value === 'fonction' ? T('ex. power-dial (minuscules, mots reliés par -)', 'e.g. power-dial (lowercase, words joined by -)') : T('choisir dans la liste', 'pick from the list');
  };
  ax.onchange = () => { fill(); inp.value = ''; inp.focus(); };
  const ok = el('button', 'primary', T('Ajouter', 'Add')), ko = el('button', null, T('Annuler', 'Cancel'));
  const close = () => { pop.remove(); document.removeEventListener('mousedown', outside, true); };
  const outside = e => { if (!pop.contains(e.target)) close(); };
  const submit = async () => {
    const v = inp.value.trim(); if (!v) return;
    const closed = ax.value === 'domaine' ? vocab.domaines : ax.value === 'outil' ? vocab.outils : null;
    if (closed && !closed.includes(v)) { say(T(ax.value + ' hors liste : ' + v, ax.value + ' not in the list: ' + v)); return; }
    if (await postTag(it, ax.value, v, true)) close();
  };
  ok.onclick = submit; ko.onclick = close;
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') close(); e.stopPropagation(); };
  // Les touches tapées dans la fenêtre (y compris sur ses boutons) ne déclenchent pas les raccourcis de la page (t, f, /…).
  pop.onkeydown = e => { if (e.key === 'Escape') close(); e.stopPropagation(); };
  pop.append(ax, inp, dl, ok, ko); document.body.append(pop);
  // Placée sous « + tag », sans déborder de l'écran (largeur connue une fois affichée).
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
  document.addEventListener('mousedown', outside, true);
  fill(); inp.focus();
}
// Validations métier (teams-watcher.ts) : ce que le métier a tranché, qualifié par la session, avec sa
// preuve. Pures et autonomes. Une validation métier n'est jamais un go.
const VAL_FR = { valide:T('validé', 'approved'), 'valide-reserve':T('validé sous réserve', 'approved with reservations'), refuse:T('refusé', 'refused'), 'a-preciser':T('à préciser', 'to clarify') };
const VAL_CH = { teams:'Teams', mail:'email', inbound:T('demande Teams', 'Teams request'), ticket:T('note sur le ticket', 'ticket note'), relayed:T('rapportée, sans écrit', 'reported, not in writing') };
function validationBadge(v) {
  if (!v || !v.total) return null;
  const ok = v.settled - v.refused, pl = (n, one, many) => n + ' ' + (n > 1 ? many : one);
  const parts = [ok ? pl(ok, T('validée', 'approved'), T('validées', 'approved')) : null, v.refused ? v.refused + T(' refus', ' refused') : null, v.pending ? v.pending + T(' à préciser', ' to clarify') : null,
    v.expected ? '⏳ ' + pl(v.expected, T('attendue', 'expected'), T('attendues', 'expected')) : null, v.unqualified ? '⚠️ ' + pl(v.unqualified, T('réponse non qualifiée', 'unqualified reply'), T('réponses non qualifiées', 'unqualified replies')) : null,
    v.unanswered ? pl(v.unanswered, T('sans réponse', 'unanswered'), T('sans réponse', 'unanswered')) : null].filter(Boolean);
  return (ok || v.refused || v.pending ? '✅ ' : '') + (parts.join(' · ') || pl(v.total, 'question', 'questions'));
}
// Âge court (comme teamsWaitLine) : « 40 min », « 3 h », « 2 j ».
const valAge = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + T(' j', ' d'); };
function validationLine(i, now) {
  const at = new Date(i.at).toLocaleString(LOCALE, { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const since = i.expectedAt ? T(' depuis ', ' for ') + valAge((now || Date.now()) - i.expectedAt) : '';
  if (!i.withdrawn && (i.state === 'attendue' || i.state === 'non-qualifiee' || i.state === 'sans-reponse'))
    return i.q + ' · ' + (i.state === 'attendue' ? T('⏳ attendue de ', '⏳ expected from ') + (i.to || '?') + since
      : i.state === 'non-qualifiee' ? T('⚠️ ' + (i.to || '?') + ' a répondu, la session n’a rien enregistré', '⚠️ ' + (i.to || '?') + ' replied, the session recorded nothing')
      : T('sans réponse de ' + (i.to || '?') + ' (attente expirée)', 'no reply from ' + (i.to || '?') + ' (wait expired)'));
  return i.q + ' · ' + (i.withdrawn ? T('retirée', 'withdrawn') : VAL_FR[i.decision] || i.decision) + ' · ' + (i.validator || '?') + ' · ' + at + ' (' + (VAL_CH[i.channel] || i.channel) + ')'
    + (i.changes ? T(' · modifiée ' + i.changes + ' fois', ' · changed ' + i.changes + (i.changes > 1 ? ' times' : ' time')) : '')
    // Recopie sur le ticket : rien tant que le module est éteint.
    + (!i.exported || i.withdrawn ? '' : i.exported === 'ok' ? T(' · 📌 recopiée sur le ticket', ' · 📌 copied to the ticket') : i.exported === 'echec' ? T(' · ⚠️ recopie en échec', ' · ⚠️ copy to the ticket failed')
      : i.exported === 'attente' ? T(' · recopie à réessayer', ' · copy to retry') : T(' · non recopiée (' + i.exported.slice(5) + ')', ' · not copied (' + i.exported.slice(5) + ')'));
}
// Bloc des validations repliable. Replié, il le reste tant que ses décisions ne changent pas : une décision
// nouvelle, modifiée ou retirée change sa signature et le rouvre. Pure (testée : server/test/page-pure.test.ts).
function valsFoldSig(items) {
  return (Array.isArray(items) ? items : []).map(i => [i.sessionId || '', i.q, i.state, i.decision, i.at, i.withdrawn ? 'w' : ''].join(':')).join('|');
}
const VALS_FOLD_KEY = 'sd.valsFolded';
let valsFolded = (() => { try { const o = JSON.parse(localStorage.getItem(VALS_FOLD_KEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } })();
// Le fil trié pour la lecture en grand : à traiter d'abord (attendue, à préciser, réponse non qualifiée, sans
// réponse), tranchées ensuite, retirées en dernier ; l'ordre reçu est gardé dans chaque groupe, les groupes vides
// sont omis. Pure (testée : server/test/page-pure.test.ts).
function valGroups(items) {
  const g = [[], [], []];
  for (const i of Array.isArray(items) ? items : []) if (i) g[i.withdrawn || i.state === 'retiree' ? 2 : i.state === 'tranchee' ? 1 : 0].push(i);
  return [['todo', T('À traiter', 'To handle')], ['done', T('Tranchées', 'Settled')], ['gone', T('Retirées', 'Withdrawn')]]
    .map(([key, label], n) => ({ key, label, items: g[n] })).filter(x => x.items.length);
}
// Une question du fil. Dans la colonne (`full` faux) elle est compacte : sa ligne d'état et la question sur deux
// lignes ; un clic la déplie (réserve, citation, session). Les questions dépliées le restent d'un rendu à l'autre :
// le bloc est reconstruit à chaque rafraîchissement.
const valsOpen = new Set();
function valRow(i, full, sess) {
  const id = (i.sessionId || '') + ':' + i.q;
  const l = el('div', 'tw val' + (i.withdrawn ? ' wd' : i.decision === 'refuse' || i.state === 'non-qualifiee' ? ' ref' : i.state === 'tranchee' ? '' : ' pre') + (full ? '' : ' fold' + (valsOpen.has(id) ? ' open' : '')), validationLine(i, data.now));
  l.append(el('div', 'tx vq', i.question));
  if (i.reserve) l.append(el('div', 'tx vx', T('Réserve : ', 'Reservation: ') + i.reserve));
  if (i.quote) l.append(el('div', 'tx vx q', T('« ' + i.quote + ' »', '"' + i.quote + '"')));
  if (sess) { const s = data.sessions.find(x => x.sessionId === i.sessionId); l.append(el('div', 'tx vx', T('Session : ', 'Session: ') + (s ? label(s) : String(i.sessionId || '?').slice(0, 8)))); }
  if (!full) {
    l.title = T('Cliquer pour déplier ou replier cette question', 'Click to unfold or fold this question');
    l.onclick = () => {
      if (String(getSelection()) !== '') return;   // une sélection de texte n'est pas un clic
      if (valsOpen.has(id)) valsOpen.delete(id); else valsOpen.add(id);
      l.classList.toggle('open', valsOpen.has(id));
    };
  }
  return l;
}
// Le fil en grand, dans une boîte large : la colonne est étroite et bornée en hauteur. Figé à l'ouverture pour ne
// pas sauter sous les yeux ; « Rafraîchir » relit les validations du moment (`get`).
function valsDialog(head, get, sess) {
  formDialog('teamdlg wide valsdlg', (d, end) => {
    const title = el('div', 'askq', head), at = el('span', 'askbody'), body = el('div', 'vbody twaits');
    const fill = () => {
      body.replaceChildren(); at.textContent = T('lu à ', 'read at ') + hhmm(Date.now());
      const groups = valGroups(get());
      for (const g of groups) { body.append(el('div', 'vg', g.label + ' · ' + g.items.length)); for (const i of g.items) body.append(valRow(i, true, sess)); }
      if (!groups.length) body.append(el('div', 'tx', T('Plus aucune question.', 'No question left.')));
    };
    const again = el('button', '', T('Rafraîchir', 'Refresh')), close = el('button', 'primary', T('Fermer', 'Close'));
    again.onclick = fill; close.onclick = () => end(null);
    const btns = el('div', 'askbtns'); btns.append(at, again, close);
    fill(); d.append(title, body, btns);
  });
}
// `get` rend les validations du moment (pour « Rafraîchir » dans la boîte) ; `sess` nomme la session de chaque question.
function valsBlock(key, items, head, get, sess) {
  const sig = valsFoldSig(items), d = el('details', 'twaits vals');
  d.open = valsFolded[key] !== sig;
  const sum = el('summary', 'vh', head), big = el('button', 'vexp', '⤢');
  big.title = T('Lire le fil en grand', 'Read the thread in a large view');
  big.onclick = e => { e.preventDefault(); e.stopPropagation(); valsDialog(head, get || (() => items), sess); };
  sum.append(big); d.append(sum);
  for (const i of items) d.append(valRow(i, false, sess));
  d.ontoggle = () => {
    if (d.open === (valsFolded[key] !== sig)) return;
    if (d.open) delete valsFolded[key]; else { delete valsFolded[key]; valsFolded[key] = sig; }
    const keys = Object.keys(valsFolded); for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete valsFolded[k];
    try { localStorage.setItem(VALS_FOLD_KEY, JSON.stringify(valsFolded)); } catch {}
  };
  return d;
}
const validationsOf = it => { const t = hostOf(it, data).teams; return (t && t.validations && it.sessionId && t.validations[it.sessionId]) || null; };

// ── Indicateurs d'une session : temps de travail et sous-agents (/api/indicators, serveur : indicators.ts) ──
// Ce que le terminal de Claude Code est seul à montrer (« Worked for 5m 12s », « Done (8 tool uses · 91k tokens · 1m 4s) »).
// Lu à l'ouverture du détail, puis toutes les 5 s au travail, 30 s sinon, et à chaque changement de statut.
// Durée d'un travail : « 34 s », « 5 min 12 », « 1 h 04 ». Pure (testée : server/test/indicators.test.ts).
function indicDur(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min' + (s % 60 ? ' ' + String(s % 60).padStart(2, '0') : '');
  return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
}
// État d'un sous-agent : 'done' (fin notée par Claude Code), 'running' (session ouverte et activité depuis moins de
// 30 min), sinon 'stopped' (interrompu avec sa session, ou fin jamais notée). Pure (testée).
function agentState(a, now, live) {
  if (a.finished) return 'done';
  return live && a.lastAt && now - a.lastAt < 30 * 60000 ? 'running' : 'stopped';
}
// La ligne d'un sous-agent. Pure (testée).
function agentLine(a, now, live) {
  const st = agentState(a, now, live), ms = a.startedAt && a.lastAt ? (st === 'running' ? Math.max(now, a.lastAt) : a.lastAt) - a.startedAt : null;
  const tok = a.tokens ? (a.tokens >= 1000 ? Math.round(a.tokens / 1000) + 'k' : a.tokens) + ' tokens' : null;
  return [(st === 'running' ? '⏳ ' : st === 'done' ? '✓ ' : '◌ ') + (a.type || T('sous-agent', 'subagent')),
    st === 'running' ? T('en cours', 'running') : st === 'stopped' ? T('fin non notée', 'no end recorded') : null,
    ms != null ? indicDur(ms) : null,
    a.tools ? a.tools + (a.tools > 1 ? T(' outils', ' tool uses') : T(' outil', ' tool use')) : null, tok,
    a.model ? String(a.model).replace(/^claude-/, '') : null, a.background ? T('arrière-plan', 'background') : null].filter(Boolean).join(' · ');
}
// Le résumé, toujours visible. Pure (testée).
function indicSummary(ind, now, live) {
  const ag = Array.isArray(ind.agents) ? ind.agents : [], n = ag.length + (ind.agentsHidden || 0), run = ag.filter(a => agentState(a, now, live) === 'running').length;
  const parts = [];
  if (ind.turns) parts.push('⏱ ' + indicDur(ind.workedMs) + T(' de travail', ' worked') + ' · ' + ind.turns + (ind.turns > 1 ? T(' tours', ' turns') : T(' tour', ' turn'))
    + (ind.turns > 1 ? T(' (le plus long ' + indicDur(ind.longestMs) + ')', ' (longest ' + indicDur(ind.longestMs) + ')') : ''));
  if (n) parts.push('🤖 ' + n + (n > 1 ? T(' sous-agents', ' subagents') : T(' sous-agent', ' subagent')) + (run ? T(', ' + run + ' en cours', ', ' + run + ' running') : ''));
  return parts.join(' · ');
}
let indic = { key: null, at: 0, since: null, data: null, busy: false };
function indicLoad(it) {
  if (!it.sessionId) return;
  const key = (it.machine || '') + '|' + it.sessionId, now = Date.now();
  if (indic.key !== key) indic = { key, at: 0, since: null, data: null, busy: false };
  const asked = !!recapAsk && recapAsk.key === key && now < recapAsk.until;   // résumé demandé : relu sans attendre
  if (indic.busy || (indic.since === it.since && now - indic.at < (asked ? 2000 : it.state === 'busy' ? 5000 : 30000))) return;
  const mine = indic; mine.busy = true; mine.since = it.since;
  fetch(sx(it, '/api/indicators?id=' + encodeURIComponent(it.sessionId)), { cache:'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
    mine.at = Date.now(); mine.busy = false;
    if (d && !d.error) { mine.data = d; if (indic === mine) { indicDraw(it); mcpDraw(it); outsDraw(it); recapDraw(it); ctxSync(); } }
  }).catch(() => { mine.at = Date.now(); mine.busy = false; });
}
// Remplit le bloc #indic de l'en-tête (créé par renderDetail) ; caché tant qu'il n'y a ni tour terminé ni sous-agent.
function indicDraw(it) {
  const box = $('indic'); if (!box) return;
  const ind = indic.key === (it.machine || '') + '|' + it.sessionId ? indic.data : null, now = (data && data.now) || Date.now(), live = it.kind !== 'closed';
  const sum = ind ? indicSummary(ind, now, live) : '';
  box.hidden = !sum; box.replaceChildren(); if (!sum) return;
  const sm = el('summary', 'vh', sum);
  sm.title = T('Temps de travail : somme des tours terminés (le tour en cours n’y est pas). Sous-agents : ceux que la session a lancés, avec leur durée, leurs appels d’outils et la taille de leur contexte.', 'Time worked: sum of the finished turns (the current turn is not in it). Subagents: those the session started, with their duration, tool uses and context size.');
  box.classList.toggle('none', !ind.agents.length);
  box.open = !!ind.agents.length && localStorage.getItem('cc.indic') === '1';
  box.ontoggle = () => { if (ind.agents.length) localStorage.setItem('cc.indic', box.open ? '1' : '0'); };
  box.append(sm);
  if (ind.agentsHidden) box.append(el('div', 'tx', T(ind.agentsHidden + ' plus anciens non listés', ind.agentsHidden + ' older ones not listed')));
  for (const a of ind.agents) {
    const st = agentState(a, now, live), l = el('div', 'tw ag ' + st, agentLine(a, now, live));
    if (a.depth > 1) l.style.marginLeft = (a.depth - 1) * 14 + 'px';
    if (a.startedAt) l.title = T('Lancé le ', 'Started ') + new Date(a.startedAt).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
    if (a.description) l.append(el('span', 'tx', ' — ' + a.description));
    box.append(l);
  }
}

// ── Pourquoi ce statut ? (/api/explain, serveur : explain.ts) ──
// L'état d'une session est déduit de plusieurs sources (fichier de session de Claude Code, hook de fin de tour, écran,
// transcript, petit modèle) : ce bloc de la fiche dit laquelle a tranché. Lu à l'ouverture du bloc, puis toutes les 3 s
// tant qu'il reste ouvert, et à chaque changement de statut. Le serveur ne relit rien pour répondre : il rend ce qu'il
// sait déjà. La page ajoute ce qu'elle seule calcule : son heuristique `asks()` et le dialogue lu à l'écran.
// Les lignes de l'explication, { k: titre, v: texte }. `c` : { now, label (état affiché), heur (asks), offer (offers),
// dialog (question ou menu lu à l'écran, ou null), screen (la page a-t-elle lu l'écran ?) }. Pure (testée).
function whyLines(ex, c) {
  const A = t => ago(Math.max(0, c.now - t)), out = [], add = (k, v) => out.push({ k, v });
  const f = ex.file || {}, b = ex.busy, hk = ex.hook || {};
  add(T('Affiché', 'Shown'), '« ' + c.label + ' »');
  add(T('Fichier de session', 'Session file'), (f.status ? T('statut « ' + f.status + ' »', 'status "' + f.status + '"') : T('statut inconnu', 'status unknown'))
    + (f.waitingFor ? T(' · attend : ', ' · waiting for: ') + f.waitingFor : '')
    + (f.updatedAt ? T(' · depuis ' + A(f.updatedAt), ' · for ' + A(f.updatedAt)) : T(' · date inconnue', ' · date unknown')));
  if (ex.headless) add(T('Terminal', 'Terminal'), T('session sans terminal (claude -p) : ni lecture d’écran ni correction, le fichier fait foi', 'session with no terminal (claude -p): no screen read and no correction, the file is the source'));
  else if (hk.stopAt) add(T('Hook de fin de tour', 'Turn-end hook'), T('reçu il y a ' + A(hk.stopAt), 'received ' + A(hk.stopAt) + ' ago')
    + (hk.afterStatus ? T(', après le dernier changement de statut', ', after the last status change') : T(', avant le dernier changement de statut : il ne compte pas', ', before the last status change: it does not count')));
  else add(T('Hook de fin de tour', 'Turn-end hook'), T('aucun reçu pour cette session depuis le démarrage du serveur', 'none received for this session since the server started'));
  if (b) {
    const s = b.screen, quietScr = T('ni « esc to interrupt » ni ligne d’activité', 'neither "esc to interrupt" nor an activity line');
    const scr = !s ? '' : s.read === 'unreadable' ? T('écran illisible à la lecture d’il y a ' + A(s.at), 'screen unreadable at the read ' + A(s.at) + ' ago')
      : T('écran lu il y a ' + A(s.at), 'screen read ' + A(s.at) + ' ago');
    let v;
    if (b.check === 'early') v = T('aucune : « busy » depuis moins de 30 s et pas de hook de fin de tour, l’écran n’est pas encore vérifié', 'none: "busy" for less than 30 s and no turn-end hook, the screen is not checked yet');
    else if (b.check === 'pending') v = T('à vérifier (' + (b.hooked ? 'hook reçu' : '« busy » depuis plus de 30 s') + '), lecture d’écran pas encore faite', 'to check (' + (b.hooked ? 'hook received' : '"busy" for more than 30 s') + '), screen not read yet');
    else if (b.check === 'busy') v = T('aucune : ', 'none: ') + scr + (s && s.read === 'unreadable' ? T(', et pas de hook : le fichier fait foi', ', and no hook: the file is the source')
      : T(', le tour est en cours', ', the turn is running') + (s && s.proof ? ' — « ' + s.proof + ' »' : '')) + (b.hooked ? T(' (malgré le hook)', ' (despite the hook)') : '');
    else if (b.check === 'confirm') v = T('en cours : ' + scr + ', calme depuis ' + A(s.idleSince) + ' (' + quietScr + ') ; corrigé au bout de 3 s', 'in progress: ' + scr + ', quiet for ' + A(s.idleSince) + ' (' + quietScr + '); corrected after 3 s');
    else if (ex.fix && ex.fix.via === 'hook') v = T('« busy » corrigé en « au repos » par le hook de fin de tour ; ', '"busy" corrected to "idle" by the turn-end hook; ')
      + (s && s.read === 'unreadable' ? T('écran illisible, le hook fait foi', 'screen unreadable, the hook is the source') : scr + ' : ' + quietScr);
    else v = T('« busy » corrigé en « au repos » d’après l’écran : ' + scr + ', calme depuis ' + A(s.idleSince) + ' (' + quietScr + ')', '"busy" corrected to "idle" from the screen: ' + scr + ', quiet for ' + A(s.idleSince) + ' (' + quietScr + ')');
    add(T('Correction', 'Correction'), v);
  } else if (!ex.headless) add(T('Correction', 'Correction'), T('aucune : le statut du fichier est repris tel quel', 'none: the status of the file is taken as is'));
  const d = ex.done;
  if (d) {
    const end = d.quiet ? T('derniers tours sans nouveauté (' + d.quiet.why + ') écartés ; dernier tour utile ', 'last turns with nothing new (' + d.quiet.why + ') set aside; last useful turn ')
      + (d.quiet.at ? T('fini il y a ' + A(d.quiet.at), 'ended ' + A(d.quiet.at) + ' ago') : T('hors de la partie lue du transcript', 'outside the part of the transcript that was read'))
      : T('tour fini il y a ' + A(d.turnEnd), 'turn ended ' + A(d.turnEnd) + ' ago');
    add(T('À relire ?', 'To review?'), end + ' ; ' + (d.seenAt ? T('vue il y a ' + A(d.seenAt), 'seen ' + A(d.seenAt) + ' ago') : T('jamais marquée vue', 'never marked seen'))
      + (d.value ? T(' → non lue', ' → unread') : T(' → déjà vue', ' → already seen'))
      + (d.known ? '' : T(' (transcript pas encore lu par le serveur : tours sans nouveauté inconnus)', ' (transcript not read by the server yet: turns with nothing new unknown)')));
  }
  const a = ex.ask;
  if (a) {
    const vd = a.verdict, offer = a.offer || c.offer;
    const judge = !a.judge ? T('inactif sur ce serveur', 'off on this server')
      : vd ? (vd.v ? T('oui', 'yes') : T('non', 'no')) + (vd.why ? ' — ' + vd.why : '') + T(' (rendu il y a ' + A(vd.at) + ')', ' (given ' + A(vd.at) + ' ago)')
      : a.hasReply ? T('verdict pas encore rendu, ou appel en échec', 'no verdict yet, or the call failed') : T('aucun message à juger', 'no message to judge');
    add(T('Attend ta décision ?', 'Waiting for your decision?'), T('règles de la page sur la fin du message : ', 'page rules on the end of the message: ') + (c.heur ? T('oui', 'yes') : T('non', 'no'))
      + (offer ? T(' (offre en fin de message)', ' (offer at the end of the message)') : '') + T(' ; petit modèle : ', '; small model: ') + judge
      + (c.heur || (vd && vd.v) ? T(' → oui', ' → yes') : T(' → non', ' → no')));
  }
  if (c.dialog) add(T('Écran', 'Screen'), T('dialogue ou menu lu à l’écran : « ', 'dialog or menu read on the screen: "') + c.dialog + T(' »', '"'));
  else if (f.status === 'waiting' && !ex.headless) add(T('Écran', 'Screen'), c.screen ? T('bloquée d’après le fichier, mais aucun dialogue ni menu reconnu à l’écran', 'blocked according to the file, but no dialog or menu recognised on the screen') : T('écran pas encore lu par la page', 'screen not read by the page yet'));
  return out;
}
let why = { key: null, at: 0, sig: null, data: null, busy: false, err: null };
function whyLoad(it) {
  if (!it.pid) return;
  const key = (it.machine || '') + '|' + it.pid, sig = it.status + '|' + it.since + '|' + !!it.done, now = Date.now();
  if (why.key !== key) why = { key, at: 0, sig: null, data: null, busy: false, err: null };
  if (why.busy || (why.sig === sig && now - why.at < 3000)) return;
  const mine = why; mine.busy = true; mine.sig = sig;
  fetch(sx(it, '/api/explain?pid=' + encodeURIComponent(it.pid)), { cache:'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
    mine.at = Date.now(); mine.busy = false;
    if (d && d.file) { mine.data = d; mine.err = null; } else mine.err = T('explication indisponible (session fermée, ou serveur plus ancien)', 'explanation unavailable (session closed, or older server)');
    if (why === mine) whyDraw(it, true);
  }).catch(() => { mine.at = Date.now(); mine.busy = false; });
}
// Question ou menu que la page lit sur l'écran de la session du détail (mêmes règles que renderDialog), en une ligne.
function whyDialog(it) {
  if (!lastScreen || selected !== it.key) return null;
  const one = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const d = parseDialog(lastScreen);
  if (d && (it.status === 'waiting' || d.foot)) return one(d.q) || one(d.opts.map(o => o.label).join(' / ')) || one(d.foot);
  const m = it.status === 'waiting' ? parseKeyMenu(lastScreen) : null;
  return m ? one(m.body.split('\n').find(x => x.trim())) || one(m.foot) : null;
}
// Remplit le bloc #whybox de la fiche (créé par renderDetail). `drawn` : appelé à l'arrivée d'une réponse, ne relance pas de lecture.
function whyDraw(it, drawn) {
  const box = $('whybox'); if (!box) return;
  const ex = why.key === (it.machine || '') + '|' + it.pid ? why.data : null;
  box.replaceChildren();
  const sm = el('summary', 'vh', '🔎 ' + T('Pourquoi ce statut ?', 'Why this status?'));
  sm.title = T('Ce qui donne son état à cette session : le fichier de session de Claude Code, le hook de fin de tour, la dernière lecture d’écran, la marque « vu » et le petit modèle. Rien n’est relu pour répondre : c’est ce que le serveur savait à l’instant de la demande.', 'What gives this session its state: Claude Code’s session file, the turn-end hook, the last screen read, the "seen" mark and the small model. Nothing is read again to answer: it is what the server knew when asked.');
  box.open = localStorage.getItem('cc.why') === '1';
  box.ontoggle = () => { localStorage.setItem('cc.why', box.open ? '1' : '0'); if (box.open) whyDraw(it); };
  box.append(sm);
  if (!box.open) return;
  if (!ex) box.append(el('div', 'tw tx', why.err || T('lecture…', 'reading…')));
  else for (const r of whyLines(ex, { now: ex.at, label: LABEL[it.state] || it.state, heur: asks(it.reply), offer: offers(it.reply), dialog: whyDialog(it), screen: lastScreen != null && selected === it.key })) {
    const l = el('div', 'tw'); l.append(el('b', null, r.k + T(' : ', ': ')), r.v); box.append(l);
  }
  if (!drawn) whyLoad(it);
}

// ── Fichiers et livrables d'une session (mêmes indicateurs : /api/indicators) ──
// Ce que les outils de la session et de ses sous-agents ont réellement écrit (Write et Edit réussis) et les pull
// requests qu'elle a créées. Un fichier écrit par une commande du terminal n'y est pas : le transcript ne le dit pas.
// S'y ajoutent les fichiers que Claude cite dans ses messages (`cited`) quand ils existent et qu'elle ne les a pas
// écrits elle-même : un cadrage relu, un export produit par un script. Un nom relatif est cherché dans les dossiers
// de la session ; un chemin absolu qu'elle a écrit ou cité est un lien où qu'il soit (un autre worktree).
// Nom affiché d'un fichier : relatif au dossier de la session quand il est dedans, sinon ses deux derniers segments.
// Pure (testée : server/test/indicators.test.ts).
function outName(path, cwd) {
  const p = String(path == null ? '' : path).replace(/\\/g, '/'), c = String(cwd == null ? '' : cwd).replace(/\\/g, '/').replace(/\/+$/, '');
  if (c && p.length > c.length + 1 && p.slice(0, c.length + 1).toLowerCase() === c.toLowerCase() + '/') return p.slice(c.length + 1);
  const parts = p.split('/').filter(Boolean);
  return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : p;
}
// Ce qui suit le nom : « nouveau » pour un fichier créé par la session, « ×3 » pour trois écritures, « cité » pour un
// fichier seulement cité dans un message. Pure (testée).
function outNote(f) {
  return [f.cited ? T('cité', 'cited') : null, f.created ? T('nouveau', 'new') : null, f.edits > 1 ? '×' + f.edits : null].filter(Boolean).join(' · ');
}
// Les lignes de la liste : fichiers écrits et fichiers cités, du plus récent au plus ancien. Pure (testée).
function outRows(ind) {
  const w = (Array.isArray(ind.files) ? ind.files : []).map(f => ({ ...f, name: f.path }));
  const c = (Array.isArray(ind.cited) ? ind.cited : []).filter(f => f && f.path).map(f => ({ path: f.path, name: f.name, at: f.at || null, cited: true }));
  return w.concat(c).sort((a, b) => (b.at || 0) - (a.at || 0));
}
// Le résumé : « 📄 12 fichiers · 🔀 2 PR » ; vide quand la session n'a rien écrit. Pure (testée).
function outsSummary(ind) {
  const n = (Array.isArray(ind.files) ? ind.files.length : 0) + (ind.filesHidden || 0) + (Array.isArray(ind.cited) ? ind.cited.length : 0), p = Array.isArray(ind.prs) ? ind.prs.length : 0;
  return [n ? '📄 ' + n + (n > 1 ? T(' fichiers', ' files') : T(' fichier', ' file')) : null, p ? '🔀 ' + p + ' PR' : null].filter(Boolean).join(' · ');
}
let outsScroll = { key: null, top: 0 };
// Remplit #outs (créé par renderDetail) : une liste dans la colonne « Contexte », un bloc dépliable dans l'en-tête.
// Dans la colonne, la liste n'est redessinée que si elle change : elle défile, et un redessin la remonterait.
function outsDraw(it) {
  const box = $('outs'); if (!box) return;
  const key = (it.machine || '') + '|' + it.sessionId, ind = indic.key === key ? indic.data : null, col = box.tagName !== 'DETAILS';
  const files = ind ? outRows(ind) : [], prs = ind && Array.isArray(ind.prs) ? ind.prs : [], sum = ind ? outsSummary(ind) : '';
  { const n = $('ctxfn'); if (n) { const k = files.length + ((ind && ind.filesHidden) || 0) + prs.length; n.textContent = col && k ? ' · ' + k : ''; } }
  const sig = JSON.stringify([key, it.cwd, files, prs, ind && ind.filesHidden]);
  if (col && box.dataset.sig === sig) return;
  box.dataset.sig = sig; box.hidden = !sum; box.replaceChildren(); if (!sum) return;
  if (!col) {
    const sm = el('summary', 'vh', sum);
    sm.title = T('Fichiers écrits par les outils de la session et de ses sous-agents, fichiers cités dans ses messages, pull requests qu’elle a créées. Un fichier écrit par une commande du terminal n’y est que s’il est cité.', 'Files written by the tools of the session and of its subagents, files named in its messages, pull requests it created. A file written by a terminal command is listed only if a message names it.');
    box.open = localStorage.getItem('cc.outs') === '1';
    box.ontoggle = () => localStorage.setItem('cc.outs', box.open ? '1' : '0');
    box.append(sm);
  }
  // Les pull requests : des pastilles sur une ligne (la date de création au survol), pour laisser la place aux fichiers.
  const pl = el('div', 'outprs');
  for (const p of prs) {
    if (!/^https?:\/\//.test(p.url)) continue;
    const a = el('a', 'outpr', '🔀 #' + p.number); a.href = p.url; a.target = '_blank'; a.rel = 'noopener';
    a.title = 'PR #' + p.number + (p.at ? T(' · créée ', ' · created ') + convWhen(p.at) : '') + '\n' + p.url;
    pl.append(a);
  }
  if (pl.childElementCount) box.append(pl);
  withFiles(it, '', () => {
    for (const x of files) {
      const l = el('div', 'tw outf'), note = [outNote(x), x.at ? convWhen(x.at) : null].filter(Boolean).join(' · ');
      l.title = x.path; l.append(fileCode(x.name, outName(x.path, it.cwd)));
      if (note) l.append(el('span', 'tx', ' · ' + note));
      box.append(l);
    }
  });
  if (ind.filesHidden) box.append(el('div', 'tx', T(ind.filesHidden + ' plus anciens non listés', ind.filesHidden + ' older ones not listed')));
  if (!col) { if (outsScroll.key !== key) outsScroll = { key, top: 0 }; box.scrollTop = outsScroll.top; box.onscroll = () => { outsScroll.top = box.scrollTop; }; }
}

// ── Résumé d'une session (mêmes indicateurs : /api/indicators → recaps) ──
// Claude Code résume la session en une ou deux phrases (où elle en est, ce qui vient ensuite) quand on y revient
// après une absence, ou à la demande (« /recap »), et l'écrit dans le transcript. La page montre le dernier, garde
// les précédents repliés, et « Résumer maintenant » envoie /recap : le résumé revient par le même chemin.
// Les résumés à montrer, du plus récent au plus ancien. Pure (testée : server/test/indicators.test.ts).
function recapRows(ind) {
  return (ind && Array.isArray(ind.recaps) ? ind.recaps : []).filter(r => r && typeof r.text === 'string' && r.text.trim()).map(r => ({ text: r.text.trim(), at: r.at || null }));
}
// Un résumé demandé depuis la page est-il encore attendu ? `ask` : { key, n, until } noté au clic, `n` étant le
// nombre de résumés écrits à ce moment. Faux dès qu'un résumé de plus est là, ou passé le délai. Pure (testée).
function recapWaiting(ask, key, total, now) {
  return !!ask && ask.key === key && now < ask.until && total <= ask.n;
}
let recapAsk = null, recapOld = { key: null, open: false }, recapFull = { key: null, text: null };
// Dans la colonne, un résumé long est coupé à quelques lignes (app.css : .rc.clamp) ; « tout lire » le déplie sur
// place, et le reste tant que ce résumé est le dernier. Le bouton n'apparaît que si le texte dépasse : mesuré à
// chaque changement de taille (largeur de la colonne, section dépliée).
function recapClamp(box, l, key, text) {
  const t = el('button', 'rcmore'); t.type = 'button';
  const set = on => { l.classList.toggle('clamp', !on); t.textContent = on ? T('réduire ▴', 'show less ▴') : T('tout lire ▾', 'read all ▾'); };
  const full = recapFull.key === key && recapFull.text === text;
  set(full); t.hidden = !full;
  t.onclick = () => { const on = l.classList.contains('clamp'); recapFull = on ? { key, text } : { key: null, text: null }; set(on); };
  box.append(t);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (l.classList.contains('clamp')) t.hidden = l.scrollHeight <= l.clientHeight + 1; }).observe(l);
}
// Remplit #recap (créé par renderDetail) : une section de la colonne « Contexte », un bloc dépliable dans l'en-tête.
// Redessiné seulement quand il change : un résumé précédent déplié le reste. Dans la colonne, la date et le bouton
// « Résumer » sont sur la ligne du titre de la section (#ctxrn, #ctxa-recap) : un résumé long ne les pousse pas hors de vue.
function recapDraw(it) {
  const box = $('recap'); if (!box) return;
  const key = (it.machine || '') + '|' + it.sessionId, ind = indic.key === key ? indic.data : null, col = box.tagName !== 'DETAILS';
  const rows = recapRows(ind), hidden = (ind && ind.recapsHidden) || 0, total = rows.length + hidden;
  const canAsk = canWrite && isLive(it) && !it.headless && !!it.pid, wait = recapWaiting(recapAsk, key, total, Date.now());
  if (recapAsk && recapAsk.key === key && !wait) recapAsk = null;
  const sig = JSON.stringify([key, rows, hidden, canAsk, wait]);
  if (box.dataset.sig === sig) return;
  const slot = col ? $('ctxa-recap') : null, when = col ? $('ctxrn') : null;
  if (slot) slot.replaceChildren(); if (when) when.textContent = rows[0] && rows[0].at ? ' · ' + convWhen(rows[0].at) : '';
  box.dataset.sig = sig; box.hidden = !rows.length && !canAsk; box.replaceChildren(); if (box.hidden) return;
  if (!col) {
    const sm = el('summary', 'vh', '📝 ' + T('Résumé', 'Summary') + (rows[0] && rows[0].at ? ' · ' + convWhen(rows[0].at) : ''));
    sm.title = T('Résumé de la session écrit par Claude Code : au retour après une absence, ou à la demande (/recap).', 'Summary of the session written by Claude Code: on coming back after an absence, or on request (/recap).');
    box.open = localStorage.getItem('cc.recap') !== '0';
    box.ontoggle = () => localStorage.setItem('cc.recap', box.open ? '1' : '0');
    box.append(sm);
  }
  const line = r => { const l = el('div', 'tw rc', r.text); if (r.at) l.title = new Date(r.at).toLocaleString(LOCALE); return l; };
  if (rows[0]) { const l = line(rows[0]); box.append(l); if (col) recapClamp(box, l, key, rows[0].text); }
  else box.append(el('div', 'tx', T('Aucun résumé pour l’instant : Claude Code en écrit un quand on revient à la session après une absence, ou à la demande.', 'No summary yet: Claude Code writes one when you come back to the session after an absence, or on request.')));
  if (canAsk) {
    const b = el('button', null, wait ? (slot ? T('⏳ demandé…', '⏳ requested…') : T('⏳ résumé demandé…', '⏳ summary requested…')) : slot ? T('↻ Résumer', '↻ Sum up') : T('📝 Résumer maintenant', '📝 Sum up now')); b.type = 'button'; b.disabled = wait;
    b.title = T('Envoie « /recap » à la session (mis en file si elle travaille) : Claude Code écrit un résumé d’une ou deux phrases, affiché ici dès qu’il est prêt', 'Sends "/recap" to the session (queued if it is working): Claude Code writes a summary of a sentence or two, shown here as soon as it is ready');
    b.onclick = async e => {
      e.preventDefault();
      if (await sendShortcut(it, '/recap')) { recapAsk = { key, n: total, until: Date.now() + 120000 }; const cur = byKey(it.key) || it; recapDraw(cur); indicLoad(cur); }
    };
    if (slot) slot.append(b); else { const l = el('div'); l.append(el('span', 'twb')); l.firstChild.append(b); box.append(l); }
  }
  if (rows.length > 1) {
    const d = el('details', 'rcold'), n = rows.length - 1 + hidden;
    d.append(el('summary', 'tx', n + (n > 1 ? T(' précédents', ' earlier ones') : T(' précédent', ' earlier one'))));
    for (const r of rows.slice(1)) { d.append(el('div', 'tx', r.at ? convWhen(r.at) : '—'), line(r)); }
    if (hidden) d.append(el('div', 'tx', T(hidden + ' plus anciens non listés', hidden + ' older ones not listed')));
    d.open = recapOld.key === key && recapOld.open; d.ontoggle = () => { recapOld = { key, open: d.open }; };
    box.append(d);
  }
}

// ── Serveurs MCP d'une session (/api/indicators → mcp, serveur : mcp.ts) ──
// Rangés par groupe comme l'écran /mcp de Claude Code. L'état est celui du DÉBUT DU DERNIER TOUR : Claude Code ne
// l'écrit dans le transcript qu'à ce moment-là. `it.mcpDown` (état) : les serveurs tombés en cours de session.
const MCP_ORDER = ['local', 'project', 'user', 'claudeai', 'plugin', 'builtin', 'other'];
// Un serveur à signaler (le serveur en décide : en échec, ou connecté plus tôt et qui ne l'est plus). Pure (testée : server/test/mcp.test.ts).
const mcpBad = s => !!(s && s.alert);
// Nom court d'un serveur pour une pastille : sans le préfixe « claude.ai ». Pure (testée).
const mcpShort = name => String(name || '').replace(/^claude\.ai /, '');
// Libellé de l'état d'un serveur. Pure (testée).
function mcpStatusText(s) {
  return ({ connected: T('connecté', 'connected'), pending: T('connexion en cours', 'connecting'), 'needs-auth': T('à authentifier', 'needs sign-in'),
    failed: T('échec', 'failed'), lost: T('déconnecté', 'disconnected'), removed: T('retiré', 'removed'), disabled: T('désactivé', 'disabled'), absent: T('non chargé', 'not loaded') })[s.status] || s.status;
}
// La ligne d'un serveur. Pure (testée).
function mcpLine(s) {
  const icon = { connected: '✔', pending: '…', 'needs-auth': '🔑', failed: '✘', lost: '✘', removed: '◌', disabled: '◌', absent: '◌' }[s.status] || '·';
  return [icon + ' ' + s.name, mcpStatusText(s), s.status === 'connected' && s.tools ? s.tools + (s.tools > 1 ? T(' outils', ' tools') : T(' outil', ' tool')) : null,
    s.why === 'account' ? T('compte changé', 'account switched') : s.why === 'blocked' ? T('bloqué', 'blocked') : s.why === 'config' ? T('plus configuré', 'no longer configured') : null,
    s.lostAt ? T('depuis le ', 'since ') + new Date(s.lostAt).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : null,
    s.error].filter(Boolean).join(' · ');
}
// Groupes non vides, dans l'ordre de /mcp : [{ group, label, servers }]. Pure (testée).
function mcpGroups(servers) {
  const L = { local: T('Local', 'Local'), project: T('Projet (.mcp.json)', 'Project (.mcp.json)'), user: T('Utilisateur', 'User'),
    claudeai: 'claude.ai', plugin: T('Plugins', 'Plugins'), builtin: T('Intégrés', 'Built-in'), other: T('Autres', 'Other') }, out = [];
  for (const g of MCP_ORDER) { const l = (servers || []).filter(s => s.group === g); if (l.length) out.push({ group: g, label: L[g], servers: l }); }
  return out;
}
// Le résumé, toujours visible : les serveurs à signaler d'abord, puis le compte. Pure (testée).
function mcpSummary(servers) {
  // Un serveur déjà cité dans « ⚠ » ne compte pas une seconde fois.
  const l = servers || [], bad = l.filter(mcpBad), n = st => l.filter(s => s.status === st && !mcpBad(s)).length;
  const parts = [];
  if (bad.length) parts.push('⚠ ' + bad.map(s => mcpShort(s.name) + ' ' + mcpStatusText(s)).join(', '));
  const on = n('connected'); parts.push(on + (on > 1 ? T(' connectés', ' connected') : T(' connecté', ' connected')));
  if (n('pending')) parts.push(n('pending') + T(' en connexion', ' connecting'));
  // Un ou deux serveurs à authentifier : nommés, pour ne pas avoir à déplier la liste.
  const auth = l.filter(s => s.status === 'needs-auth' && !mcpBad(s));
  if (auth.length) parts.push(auth.length > 2 ? auth.length + T(' à authentifier', ' need sign-in')
    : '🔑 ' + auth.map(s => mcpShort(s.name)).join(', ') + (auth.length > 1 ? T(' à authentifier', ' need sign-in') : T(' à authentifier', ' needs sign-in')));
  return '🔌 MCP · ' + parts.join(' · ');
}
// Les serveurs connectés d'un groupe, à la suite du nom du groupe (le détail de chacun est au survol) ; '' s'il n'y en a pas.
// Pure (testée).
function mcpOkLine(servers) {
  const ok = (servers || []).filter(s => s.status === 'connected' && !mcpBad(s));
  return ok.length ? '✔ ' + ok.map(s => s.name).join(' · ') : '';
}
// ── Navigateur qu'une session pilote par l'extension Chrome (état : it.browser, serveur : browser.ts) ──
// `b` : { state, name, deviceId, at, blocked }, état du DERNIER appel de la session au navigateur. `chrome` : la case
// « Chrome » du poste de la session (sonde `chrome` de modules.connections), ou null — autre poste, ou sonde absente.
// browserLine : ce que dit la fiche. Pure (testée : server/test/browser.test.ts).
function browserLine(b) {
  if (!b || !b.state) return '';
  const who = b.name ? T(' « ' + b.name + ' »', ' "' + b.name + '"') : '';
  return '🌐 ' + ({ driving: T('pilote le navigateur', 'drives the browser') + who,
    choose: T('navigateur à choisir : plusieurs sont connectés au compte', 'browser to choose: several are connected to the account'),
    absent: T('extension Chrome non connectée', 'Chrome extension not connected'),
    timeout: T('choix demandé dans Chrome, personne n’a répondu', 'choice asked in Chrome, nobody answered') })[b.state];
}
// browserTag : ce qui mérite un regard, ou null. Une session arrêtée (`blocked` : le refus n'a pas encore été suivi d'un
// prompt) ; ou une session qui pilote un navigateur APRÈS que le Chrome de son poste s'est fermé : c'est donc celui
// d'un autre poste, pris d'office parce qu'il était le seul connecté. Pure (testée).
function browserTag(b, chrome, place) {
  if (!b || !b.state) return null;
  if (b.blocked && b.state !== 'driving') return { level: 'ask', text: ({ choose: T('navigateur à choisir', 'browser to choose'), absent: T('extension non connectée', 'extension not connected'), timeout: T('Chrome ne répond pas', 'Chrome does not answer') })[b.state],
    tip: browserLine(b) + '\n' + T('La session s’est arrêtée là-dessus à son dernier appel au navigateur.', 'The session stopped on this at its last browser call.') };
  if (b.state === 'driving' && chrome && chrome.state === 'off' && b.at != null && chrome.since != null && b.at > chrome.since) return { level: 'waiting', text: T('pilote un autre poste', 'drives another machine'),
    tip: browserLine(b) + '\n' + T('Aucun Chrome de ce poste ne faisait tourner l’extension à ce moment-là : le navigateur qui a répondu est celui d’un autre poste connecté au même compte.', 'No Chrome on this machine was running the extension at that time: the browser that answered is on another machine connected to the same account.') };
  if (place && place.level === 'waiting') return { level: 'waiting', text: place.text, tip: browserLine(b) + '\n' + place.tip };
  return null;
}
// ── Sur quel poste est un navigateur ── Rien de ce que reçoit une session ne le dit. Le seul repère d'un poste est le
// navigateur auquel SON Claude Code s'est apparié (état : `pairedBrowser`, d'ici et de chaque autre poste). `pairs` :
// [{ machine, id, name }], machine '' pour le poste d'ici. Ce n'est pas une preuve d'emplacement : c'est pourquoi deux
// postes appariés au même navigateur sont dits.
// browserPlace : le navigateur que pilote la session `b` du poste `machine`, rapproché des postes. Son identifiant est
// celui qu'elle a choisi (`select_browser`), sinon celui de l'appariement de son poste, qu'elle prend d'office
// (`sure` : faux). → { id, sure, owners, level, text, tip } ; `level` : '' rien à dire, 'ask' deux postes sont appariés à
// ce navigateur, 'waiting' c'est celui d'un autre poste. null : rien à rapprocher. Pure (testée).
function browserPlace(b, machine, pairs) {
  if (!b || b.state !== 'driving') return null;
  const me = machine || '', list = pairs || [], mine = list.find(p => p.machine === me);
  const id = b.deviceId || (mine && mine.id) || ''; if (!id) return null;
  const sure = !!b.deviceId, owners = list.filter(p => p.id === id).map(p => p.machine), others = owners.filter(m => m !== me);
  const named = m => m === '' ? T('ce poste-ci', 'this machine') : m, why = sure ? T('Navigateur choisi par la session.', 'Browser chosen by the session.') : T('La session n’a pas choisi de navigateur : elle prend celui auquel Claude Code de son poste est apparié.', 'The session chose no browser: it takes the one Claude Code of its machine is paired with.');
  if (!owners.length) return { id, sure, owners, level: '', text: T('navigateur d’un poste inconnu', 'browser of an unknown machine'), tip: why + ' ' + T('Aucun poste relié n’est apparié à ce navigateur.', 'No linked machine is paired with this browser.') };
  if (!owners.includes(me)) return { id, sure, owners, level: 'waiting', text: T('navigateur de ', 'browser of ') + others.map(named).join(', '),
    tip: why + ' ' + T('Ce navigateur est celui auquel un autre poste est apparié, pas celui du poste de la session.', 'This browser is the one another machine is paired with, not the one of the session’s machine.') };
  if (others.length) return { id, sure, owners, level: 'ask', text: T('même navigateur que ', 'same browser as ') + others.map(named).join(', '),
    tip: why + ' ' + T('Deux postes sont appariés à ce même navigateur : l’un des deux pilote le Chrome de l’autre. Sur le poste en trop, choisir son propre Chrome (/chrome).', 'Two machines are paired with this same browser: one of them drives the other’s Chrome. On the extra one, pick its own Chrome (/chrome).') };
  return { id, sure, owners, level: '', text: T('apparié à ', 'paired with ') + named(me), tip: why };
}
// Les autres postes appariés au même navigateur que le poste d'ici ; [] quand il n'y en a pas. Pure (testée).
function browserClash(pairs) {
  const mine = (pairs || []).find(p => p.machine === '');
  return mine ? pairs.filter(p => p.machine !== '' && p.id === mine.id).map(p => p.machine) : [];
}
// Une option de dialogue qui cite l'identifiant d'un navigateur (la question « quel navigateur ? » de Claude Code les
// met entre parenthèses) : le poste apparié à ce navigateur, '' sinon. Pure (testée).
function browserOptionNote(text, pairs) {
  const t = String(text || '').toLowerCase();
  const l = (pairs || []).filter(p => p.id && t.includes(String(p.id).toLowerCase())).map(p => p.machine === '' ? T('ce poste-ci', 'this machine') : p.machine);
  return l.length ? '🖧 ' + l.join(', ') : '';
}
function browserPairs() {
  const out = [], put = (machine, p) => { if (p && p.deviceId) out.push({ machine, id: p.deviceId, name: p.name || '' }); };
  put('', data && data.pairedBrowser);
  for (const p of (data && data.peers) || []) if (p && p.name) put(p.name, p.host && p.host.pairedBrowser);
  return out;
}
// La case « Chrome » du poste d'une session : celle d'ici pour une session d'ici, rien pour une session d'un autre poste.
function chromeOf(it) { return it.machine ? null : (((data && data.connections && data.connections.list) || []).find(c => c.kind === 'chrome') || null); }
// ── Compte d'une session, relance à la fin du tour ──
// Le serveur marque `formerAccount` la session dont le process a démarré avant la bascule de compte et qui n'a pas
// retravaillé sous le nouveau (usage.ts), et tient les demandes de relance différée (`relaunchLater` de l'état, par
// identifiant de session : relaunch-later.ts). accountTag est PURE (testée) : (restée sur l'ancien compte ?, demande de
// relance ou null) → null, ou { text, tip, bad }. La demande l'emporte : elle dit ce qui va se passer.
function accountTag(former, later) {
  if (later) return { text: T('↻ relance en fin de tour', '↻ restart at end of turn'), bad: false,
    tip: T('Le serveur relance cette session (/exit puis --resume) dès qu’elle est au repos', 'The server restarts this session (/exit then --resume) as soon as it is idle') + (former ? T(' : elle passera sur le compte connecté', ': it will move to the signed-in account') : '') + (later.why ? T('.\nEn attente : ', '.\nWaiting: ') + later.why : '.') };
  if (former) return { text: T('ancien compte', 'former account'), bad: true,
    tip: T('Son process a démarré avant le changement de compte et n’a pas retravaillé sous le nouveau : elle consomme encore l’ancien compte, ou perdra ses connecteurs MCP au prochain tour. Relance-la (vue d’ensemble : « Relancer les sessions ») pour la passer sur le compte connecté.', 'Its process started before the account switch and has not worked under the new one: it still uses the former account, or will lose its MCP connectors at its next turn. Restart it (overview: "Restart sessions") to move it to the signed-in account.') };
  return null;
}
function accountTagEl(it, cls) {
  if (!isLive(it)) return null;
  const l = hostOf(it, data).relaunchLater, g = accountTag(!!it.formerAccount, (l && it.sessionId && l[it.sessionId]) || null); if (!g) return null;
  const x = el('span', cls + ' navtag' + (g.bad ? ' bad' : ''), g.text); x.title = g.tip; return x;
}
function browserTagEl(it, cls) { const g = isLive(it) ? browserTag(it.browser, chromeOf(it), browserPlace(it.browser, it.machine, browserPairs())) : null; if (!g) return null; const x = el('span', cls + ' navtag' + (g.level === 'waiting' ? ' bad' : ''), '🌐 ' + g.text); x.title = g.tip; return x; }
// Pastille d'une session dont un serveur MCP est tombé (état : it.mcpDown) ; '' sinon. Pure (testée).
function mcpDownTag(down) {
  const l = Array.isArray(down) ? down : [];
  if (!l.length) return '';
  return l.length === 1 ? T('🔌 ' + mcpShort(l[0]) + ' déconnecté', '🔌 ' + mcpShort(l[0]) + ' disconnected') : T('🔌 ' + l.length + ' MCP déconnectés', '🔌 ' + l.length + ' MCP servers disconnected');
}
// Que proposer pour les serveurs signalés : `reconnect` (un serveur déconnecté ou en échec : /mcp reconnect all peut le
// ramener), `signIn` (ceux qui demandent une nouvelle connexion au compte du service : seul /mcp le fait). Pure (testée).
function mcpFix(servers) {
  const bad = (servers || []).filter(mcpBad);
  return { reconnect: bad.some(s => s.status !== 'needs-auth'), signIn: bad.filter(s => s.status === 'needs-auth').map(s => s.name) };
}
const MCP_DOWN_HINT = () => T('Serveurs MCP connectés plus tôt dans cette session et qui ne le sont plus (déconnectés, à authentifier de nouveau, en échec), d’après le dernier début de tour où leur état a changé. Dans le détail, « Reconnecter les MCP » envoie /mcp reconnect all.', 'MCP servers connected earlier in this session that no longer are (disconnected, need signing in again, failed), as of the last turn start where their state changed. In the detail, "Reconnect MCP servers" sends /mcp reconnect all.');
// Remplit le bloc #mcpbox de l'en-tête (créé par renderDetail) ; caché sans serveur connu ou pour une session fermée.
function mcpDraw(it) {
  const box = $('mcpbox'); if (!box) return;
  const ind = indic.key === (it.machine || '') + '|' + it.sessionId ? indic.data : null, m = ind && ind.mcp;
  const servers = m && Array.isArray(m.servers) ? m.servers : [];
  box.hidden = it.kind === 'closed' || !servers.length; box.replaceChildren(); if (box.hidden) return;
  const bad = servers.some(mcpBad), sm = el('summary', 'vh' + (bad ? ' bad' : ''), mcpSummary(servers));
  sm.title = T('Serveurs MCP de la session, rangés comme dans /mcp. Claude Code n’écrit leur état qu’au début d’un tour, et seulement quand il change', 'MCP servers of the session, grouped as in /mcp. Claude Code writes their state only at the start of a turn, and only when it changes')
    + (m.at ? T(' ; dernier changement relevé : ', '; last change seen: ') + new Date(m.at).toLocaleString(LOCALE) : '') + T('. Un serveur tombé ou revenu depuis le dernier tour n’apparaît qu’au tour suivant.', '. A server that dropped or came back since the last turn shows only at the next turn.')
    + (m.hidden ? T(' ' + m.hidden + (m.hidden > 1 ? ' serveurs masqués' : ' serveur masqué') + ' par le réglage ui.mcpHidden.', ' ' + m.hidden + (m.hidden > 1 ? ' servers hidden' : ' server hidden') + ' by the ui.mcpHidden setting.') : '');
  box.open = localStorage.getItem('cc.mcp') === '1';
  box.ontoggle = () => localStorage.setItem('cc.mcp', box.open ? '1' : '0');
  box.append(sm);
  // Le navigateur que la session pilote par l'extension (état : it.browser), au dernier appel qu'elle lui a fait.
  if (browserLine(it.browser)) {
    const pl = browserPlace(it.browser, it.machine, browserPairs()), g = isLive(it) ? browserTag(it.browser, chromeOf(it), pl) : null;
    const l = el('div', 'tw ms' + (g || (pl && pl.level) ? ' alert' : ''), browserLine(it.browser) + (g && g.level === 'waiting' ? ' — ' + g.text : pl ? ' · ' + pl.text : ''));
    l.title = (g ? g.tip + '\n' : pl ? pl.tip + '\n' : '') + T('État du dernier appel de la session au navigateur', 'State as of the session’s last browser call') + (it.browser.at ? T(' : ', ': ') + new Date(it.browser.at).toLocaleString(LOCALE) : '') + '.';
    box.append(l);
  }
  const fix = mcpFix(servers);
  if (fix.reconnect && canWrite && isLive(it)) {
    const b = el('button', null, T('🔄 Reconnecter les MCP', '🔄 Reconnect MCP servers'));
    b.title = T('Envoie « /mcp reconnect all » à la session (mis en file si elle travaille)', 'Sends "/mcp reconnect all" to the session (queued if it is working)');
    b.onclick = e => { e.preventDefault(); sendShortcut(it, '/mcp reconnect all'); };
    const l = el('div'); l.append(el('span', 'twb')); l.firstChild.append(b); box.append(l);
  }
  // Une reconnexion ne refait pas la connexion au compte du service : Claude Code demande /mcp, dans la session.
  if (fix.signIn.length) box.append(el('div', 'tx', T('🔑 ' + fix.signIn.map(mcpShort).join(', ') + ' : à authentifier de nouveau — ouvrez la session et lancez /mcp.',
    '🔑 ' + fix.signIn.map(mcpShort).join(', ') + ': sign in again — open the session and run /mcp.')));
  for (const g of mcpGroups(servers)) {
    const h = el('div', 'tx mg', g.label);
    if (g.group === 'user' && m.files && m.files.user) h.title = m.files.user;
    if (g.group === 'project' && m.files && m.files.project) h.title = m.files.project;
    box.append(h);
    // Les serveurs connectés tiennent sur la ligne du groupe (le détail de chacun au survol) ; ceux qui demandent
    // un geste ont chacun leur ligne.
    const okLine = mcpOkLine(g.servers), ok = s => s.status === 'connected' && !mcpBad(s);
    if (okLine) { const l = el('span', 'ms connected', okLine); l.title = g.servers.filter(ok).map(mcpLine).join('\n'); h.append(' ', l); }
    for (const s of g.servers.filter(s => !ok(s))) { const l = el('div', 'tw ms ' + s.status + (mcpBad(s) ? ' alert' : ''), mcpLine(s)); if (s.error) l.title = s.error; box.append(l); }
  }
}

// Réponses Teams attendues (teams-watcher.ts) : une ligne par
// attente. Pure et autonome (testée : server/test/page-pure.test.ts).
function teamsWaitLine(w, now, remindersOn) {
  const d = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + T(' j', ' d'); };
  const day = t => new Date(t).toLocaleDateString(LOCALE, { timeZone: 'Europe/Paris' });
  const at = t => (day(t) === day(now) ? '' : new Date(t).toLocaleDateString(LOCALE, { timeZone: 'Europe/Paris', weekday: 'short' }) + ' ')
    + new Date(t).toLocaleTimeString(LOCALE, { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
  const who = w.chatLabel || T('le chat Teams', 'the Teams chat');
  if (w.status === 'replied') return T('💬 ' + (w.replyFrom || who) + ' a répondu il y a ' + d(now - (w.repliedAt ?? now)), '💬 ' + (w.replyFrom || who) + ' replied ' + d(now - (w.repliedAt ?? now)) + ' ago') + (w.lastError ? T(' · pas encore transmise (' + w.lastError + ')', ' · not passed on yet (' + w.lastError + ')') : T(' · transmission en cours', ' · passing it on'));
  let s = T('⏳ attend ' + who + ' depuis ' + d(now - (w.firstSentAt ?? w.sentAt)), '⏳ waiting for ' + who + ' for ' + d(now - (w.firstSentAt ?? w.sentAt)));
  if (w.reminders) s += ' · ' + w.reminders + (w.reminders > 1 ? T(' relances faites', ' reminders sent') : T(' relance faite', ' reminder sent'));
  if (w.alertedAt) return T('🔔 ' + who + ' n’a pas répondu depuis ' + d(now - (w.firstSentAt ?? w.sentAt)) + (w.reminders ? ' malgré ' + w.reminders + (w.reminders > 1 ? ' relances' : ' relance') : ''), '🔔 ' + who + ' has not replied for ' + d(now - (w.firstSentAt ?? w.sentAt)) + (w.reminders ? ' despite ' + w.reminders + (w.reminders > 1 ? ' reminders' : ' reminder') : ''));
  if (w.next && w.next.kind === 'remind' && remindersOn) s += T(' · relance à ', ' · reminder at ') + at(w.next.at);
  else if (w.next && w.next.kind === 'alert') s += T(' · alerte à ', ' · alert at ') + at(w.next.at);
  if (w.lastError) s += ' (' + w.lastError + ')';
  return s;
}
// Boutons d'une attente : la règle est dans teams-watcher.ts, le serveur l'appelle.
async function teamsWaitAction(it, w, action) {
  if (!canWrite) return;
  try {
    const r = await fetch('/api/teams-wait', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ sessionId: it.sessionId, messageId: w.messageId, action }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) { say(j.error || T('action refusée', 'action refused')); return; }
    say(action === 'dismiss' ? T('attente fermée', 'wait closed') : action === 'remind' ? T('relance demandée : la session va écrire dans le chat', 'reminder requested: the session will write in the chat') : T('relance repoussée au prochain jour ouvré, 10 h', 'reminder postponed to the next working day, 10:00')); tick();
  } catch { say(T('action impossible', 'action failed')); }
}
// Rangée dans « ⏳ Attente Teams » : session terminée-à-relire, inactive ou fermée qui a au moins une attente OUVERTE
// (pas encore de réponse). Une réponse arrivée (replied), une session au travail, bloquée ou qui attend ta décision
// restent dans leur groupe : il y a quelque chose à voir. Pure (testée : server/test/page-pure.test.ts).
function teamsHeld(state, waits) {
  return ['done', 'idle', 'closed'].includes(state) && (waits || []).some(w => w.status === 'open');
}
const teamsWaitsOf = it => { const t = hostOf(it, data).teams; return (t && t.sessions && it.sessionId && t.sessions[it.sessionId]) || []; };
// Demande Teams ENTRANTE : la session a été ouverte par le veilleur pour un message reçu en direct. Elle
// propose une réponse ; l'envoi au collègue est un geste de l'utilisateur, en deux clics (le rendu repart toutes les 2 s :
// l'armement vit ici, pas dans le bouton).
const teamsInboundOf = it => { const t = hostOf(it, data).teams; return (t && t.inbound && it.sessionId && t.inbound[it.sessionId]) || null; };
let inboundArmed = { id: null, at: 0 };
const inboundIsArmed = it => inboundArmed.id === it.sessionId && Date.now() - inboundArmed.at < 6000;
function teamsInboundOrder(inb) {
  return 'Envoie ta réponse proposée telle quelle à ' + (inb.chatLabel || inb.from) + ' dans le chat Teams (chatId ' + inb.chatId + '), avec le pied de suivi habituel.';
}
async function teamsInboundSend(it, inb) {
  if (!canWrite) return;
  if (!inboundIsArmed(it)) { inboundArmed = { id: it.sessionId, at: Date.now() }; renderDetail(); return; }
  inboundArmed = { id: null, at: 0 };
  try {
    const r = await (await fetch('/api/send?pid=' + it.pid, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ text: teamsInboundOrder(inb) }) })).json();
    say(r.error ? r.error : T('la session envoie la réponse à ' + (inb.chatLabel || inb.from), 'the session is sending the reply to ' + (inb.chatLabel || inb.from))); tick();
  } catch { say(T('envoi impossible', 'could not send')); }
}
// Clic sur une tuile : la liste ne montre plus que cet état (groupes dépliés) ; 2e clic sur la même tuile : retiré.
function filterState(st) {
  const q = $('q'), tok = stateToken(st), cur = q.value.trim().split(/\s+/).filter(Boolean), had = cur.some(x => norm(x) === norm(tok));
  q.value = cur.filter(x => !isStateToken(x)).concat(had ? [] : [tok]).join(' ');
  setPane(false); renderList(); scheduleFind(); renderOverview();
}
const activeState = () => { const t = $('q').value.trim().split(/\s+/).find(isStateToken); return t ? norm(t).match(STATE_TOKEN)[2] : null; };
function filterTag(t) {
  const q = $('q'), tok = tagToken(t), cur = q.value.trim().split(/\s+/).filter(Boolean);
  q.value = (cur.includes(tok) ? cur.filter(x => x !== tok) : cur.concat(tok)).join(' ');   // 2e clic : retire le filtre
  renderList(); scheduleFind();
}
// ── Suggestions de la recherche ──
// Le début d'un filtre (« do », « ta »…) propose les filtres « axe: » ; l'axe choisi, ses valeurs présentes dans la
// liste, les plus fréquentes d'abord, avec le nombre de sessions qu'elles gardent parmi celles que les AUTRES mots de
// la recherche retiennent. Seul le dernier mot se complète (curseur en fin de zone).
// Calcul PUR (testé). `items` : allItems() ; `L` : { axes:[{ name, desc }], alias:{ autre nom → axe }, origine,
// state : libellés d'affichage, match(it, mot) : le prédicat de la liste }. Rend null (rien à proposer) ou
// { start, token, mode:'axis'|'value', items:[{ insert, label, hint, n }] } — `insert` remplace value.slice(start).
function searchSuggest(value, items, L) {
  const v = String(value || ''), start = v.search(/\S*$/), token = norm(v.slice(start)), others = norm(v.slice(0, start)).split(/\s+/).filter(Boolean);
  const pool = items.filter(it => !it.hidden && others.every(t => L.match(it, t)));
  const TAGS = ['domaine', 'outil', 'fonction', 'origine', 'hd'];
  // Valeurs d'un axe : slug → { insert, label, hint, n } (n : sessions distinctes du pool qui la portent).
  const valuesOf = (axis, word) => {
    const out = new Map();
    const add = (slug, label, hint, seen) => {
      if (!slug || /\s/.test(slug) || others.includes(word + ':' + slug) || seen.has(slug)) return;
      seen.add(slug); const x = out.get(slug) || { insert: word + ':' + slug, label, hint, n: 0 }; x.n++; out.set(slug, x);
    };
    for (const it of pool) {
      const seen = new Set();
      if (axis === 'etat') { if (it.state) add(it.state, L.state[it.state] || it.state, '', seen); continue; }
      if (axis === 'poste') { if (it.machine) add(norm(it.machine), it.machine, '', seen); continue; }
      for (const t of it.tags || []) {
        if (!TAGS.includes(t.axis) || (axis !== 'tag' && t.axis !== axis)) continue;
        add(tagSlug(t.v), t.axis === 'origine' ? L.origine[t.v] || t.v : t.v, axis === 'tag' ? t.axis : '', seen);
      }
    }
    return [...out.values()];
  };
  const m = /^([a-z]+):(.*)$/.exec(token);
  if (!m) {
    if (!token && v.trim()) return null;           // espace après un mot : on ne propose rien tant qu'il n'y a pas un début
    const list = L.axes.filter(a => a.name.startsWith(token) && valuesOf(L.alias[a.name] || a.name, a.name).length)
      .map(a => ({ insert: a.name + ':', label: a.name + ':', hint: a.desc, n: 0 }));
    return list.length ? { start, token, mode: 'axis', items: list } : null;
  }
  const axis = L.alias[m[1]] || m[1];
  if (!L.axes.some(a => (L.alias[a.name] || a.name) === axis)) return null;
  const q = m[2], list = valuesOf(axis, m[1]).filter(x => !q || x.insert.slice(m[1].length + 1).includes(q) || norm(x.label).includes(q));
  const head = x => x.insert.slice(m[1].length + 1).startsWith(q) || norm(x.label).startsWith(q) ? 0 : 1;
  list.sort((a, b) => head(a) - head(b) || b.n - a.n || a.label.localeCompare(b.label));
  return list.length ? { start, token, mode: 'value', items: list } : null;
}
// Axes proposés, dans l'ordre affiché ; « etat »/« state » et « poste »/« machine » : deux mots pour le même filtre.
const SEARCH_AXES = () => [
  { name: 'domaine', desc: T('domaine métier', 'business domain') }, { name: 'outil', desc: T('outil, technologie', 'tool, technology') },
  { name: 'fonction', desc: T('fonctionnalité', 'feature') }, { name: 'origine', desc: T('lanceur, automate, interactive', 'launcher, automation, interactive') },
  { name: 'hd', desc: T('numéro de ticket', 'ticket number') }, { name: 'tag', desc: T('tous les axes de tags', 'all tag axes') },
  { name: T('etat', 'state'), desc: T('état de la session', 'session state') }, { name: 'poste', desc: T('machine qui porte la session', 'machine running the session') }];
const SEARCH_ALIAS = { state: 'etat', machine: 'poste' };
// Ligne surlignée (-1 : aucune — un début de mot n'est pas forcément un filtre, Entrée garde alors son sens : ouvrir la
// 1re session ; les valeurs d'un axe, elles, partent surlignées) ; mode du dernier rendu ; texte fermé par Échap.
let qSel = -1, qMode = null, qShut = null;
function qBox() {
  let b = document.querySelector('.qmenu');
  if (!b) { b = el('div', 'slashmenu qmenu'); b.hidden = true; $('q').after(b); }
  b.style.top = ($('q').offsetTop + $('q').offsetHeight + 4) + 'px';
  return b;
}
function qRender() {
  const inp = $('q'), box = qBox();
  const atEnd = inp.selectionStart === inp.value.length && inp.selectionEnd === inp.value.length;
  const st = document.activeElement === inp && atEnd && qShut !== inp.value ? searchSuggest(inp.value, allItems(),
    { axes: SEARCH_AXES(), alias: SEARCH_ALIAS, origine: ORIGINE_FR, state: LABEL, match: (it, t) => tagMatch(it, t) ?? it.hay.includes(t) }) : null;
  box.replaceChildren();
  if (!st) { box.hidden = true; qSel = -1; qMode = null; return null; }
  if (st.mode !== qMode) { qMode = st.mode; qSel = st.mode === 'value' ? 0 : -1; }
  const items = st.items.slice(0, 40); qSel = Math.min(qSel, items.length - 1);
  items.forEach((x, i) => {
    const r = el('div', 'srow' + (i === qSel ? ' sel' : ''));
    r.append(el('span', 'sn', x.label));
    if (st.mode === 'value' && tagSlug(x.label) !== x.insert.slice(x.insert.indexOf(':') + 1)) r.append(el('span', 'sa', x.insert));   // ce qui sera tapé, s'il diffère du libellé
    r.append(el('span', 'sd', x.hint || ''));
    if (x.n) r.append(el('span', 'st', String(x.n)));
    r.onmousedown = e => { e.preventDefault(); qComplete(st, x); };
    box.append(r);
  });
  if (st.items.length > items.length) box.append(el('div', 'snote', T('… ' + (st.items.length - items.length) + ' de plus : précise', '… ' + (st.items.length - items.length) + ' more: type more')));
  box.append(el('div', 'snote', T('↑ ↓ choisir · Tab ou Entrée compléter · Échap fermer', '↑ ↓ choose · Tab or Enter complete · Esc close')));
  box.hidden = false;
  const cur = box.querySelector('.srow.sel'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  return { st, items };
}
// Un axe complété laisse le curseur après « : » (le menu passe à ses valeurs) ; une valeur, après une espace.
function qComplete(st, x) {
  const inp = $('q');
  inp.value = inp.value.slice(0, st.start) + x.insert + (st.mode === 'value' ? ' ' : '');
  inp.setSelectionRange(inp.value.length, inp.value.length); inp.focus();
  qSel = -1; qMode = null;
  renderList(); scheduleFind(); qRender();
}
function qAttach() {
  const inp = $('q');
  inp.addEventListener('input', () => { if (qShut !== inp.value) qShut = null; qRender(); });
  inp.addEventListener('focus', () => qRender());
  inp.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inp) qBox().hidden = true; }, 150));
  inp.addEventListener('keyup', e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) qRender(); });
  inp.addEventListener('click', () => qRender());
  inp.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || qBox().hidden) return;
    const open = qRender(); if (!open) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); }, n = open.items.length;
    if (e.key === 'Escape') { stop(); qShut = inp.value; qRender(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); qSel = qSel < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (qSel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; qRender(); }
    else if (e.key === 'Tab' && !e.shiftKey) { stop(); qComplete(open.st, open.items[Math.max(qSel, 0)]); }
    else if (e.key === 'Enter' && qSel >= 0) { stop(); qComplete(open.st, open.items[qSel]); }
  });
}
const byKey = key => allItems().find(it => it.key === key);

// ── Changements (git) d'une session ouverte : worktree (déduit de ses commandes), fichiers non commités, commits
// non poussés, retard sur master. « Peut se fermer » : inactive, rien à commiter ni à pousser, et PR mergée — ou
// branche poussée déjà intégrée à master.
// Sans worktree (jamais créé, ou déjà purgé), la session travaillait dans la copie principale, partagée : son
// désordre n'est pas le sien — seule la PR compte.
// ── Tâches PROGRAMMÉES par la session elle-même (CronCreate, réveil d'une boucle /loop) : le serveur rejoue son
// transcript (scheduled.ts). Sauf « durable », elles vivent dans le process : fermer ou relancer la session les annule.
const schedOf = it => (it && Array.isArray(it.scheduled) ? it.scheduled : []);
const schedFragile = it => schedOf(it).filter(j => !j.durable);
function schedWhen(j, now) {
  if (!j.at) return T('heure inconnue', 'unknown time');
  const d = new Date(j.at), hm = d.toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' });
  const day = d.toDateString() === new Date(now).toDateString() ? '' : d.toDateString() === new Date(now + 86400000).toDateString() ? T('demain ', 'tomorrow ')
    : d.toLocaleDateString(LOCALE, { weekday:'short', day:'numeric', month:'short' }) + ' ';
  return day + T('à ', 'at ') + hm + (j.at > now ? T(' (dans ' + ago(j.at - now) + ')', ' (in ' + ago(j.at - now) + ')') : T(' (maintenant)', ' (now)'));
}
function schedLine(j, now) {
  const what = j.kind === 'wakeup' ? T('réveil programmé', 'scheduled wake-up')
    : j.recurring ? T('tâche récurrente', 'recurring task') + (j.cron ? ' « ' + j.cron + ' »' : '') + T(', prochaine', ', next') : T('tâche programmée', 'scheduled task');
  return '⏰ ' + what + ' ' + schedWhen(j, now);
}
const schedList = it => schedOf(it).map(j => schedLine(j, data.now) + (j.prompt ? '\n  « ' + j.prompt.slice(0, 240) + ' »' : '')).join('\n');
const SCHED_WARN = T('Liée à cette session : la fermer ou la relancer annule la tâche.', 'Tied to this session: closing or relaunching it cancels the task.');
const prMerged = it => !!(it.prInfo && it.prInfo.state === 'MERGED');
const closable = it => {
  const g = it.git; if (it.kind !== 'open' || it.headless || it.status !== 'idle' || !g || schedFragile(it).length) return false;
  if (!g.worktree) return prMerged(it);
  if (g.nFiles || (g.upstream && g.ahead)) return false;
  return prMerged(it) || !!(g.upstream && g.merged);
};
// « ✓ peut se fermer », suivi de ce que la fermeture automatique en fera (état `autoClose`, réglage du même nom) :
// l'heure prévue, ou pourquoi le serveur la laisse ouverte. Pure.
function closableLabel(plan, now) {
  const base = T('✓ peut se fermer', '✓ can be closed');
  if (!plan) return base;
  if (plan.why) return base + T(' · pas fermée seule : ', ' · not closed by itself: ') + plan.why;
  if (!plan.at) return base;
  return base + (plan.at > now ? T(' · fermeture auto dans ' + ago(plan.at - now), ' · closes by itself in ' + ago(plan.at - now)) : T(' · fermeture auto imminente', ' · closing by itself shortly'));
}
// Session au repos hors de tout worktree que la fermeture automatique retient (réglage
// `autoClose.outsideWorktreeAfterMinutes`) : l'heure prévue, ou pourquoi le serveur la laisse ouverte. Pure.
function outsideCloseLabel(plan, now) {
  if (!plan) return '';
  const base = T('⏲ au repos hors worktree', '⏲ idle outside any worktree');
  if (plan.why) return base + T(' · pas fermée seule : ', ' · not closed by itself: ') + plan.why;
  if (!plan.at) return '';
  return base + (plan.at > now ? T(' · fermeture auto dans ' + ago(plan.at - now), ' · closes by itself in ' + ago(plan.at - now)) : T(' · fermeture auto imminente', ' · closing by itself shortly'));
}
const closableText = it => { const ac = hostOf(it, data).autoClose; return closableLabel(ac && it.sessionId ? ac[it.sessionId] : null, data ? data.now : 0); };
// « Peut se fermer » dit dans la fiche d'une session d'ailleurs aussi : même règle, lue seulement — `closable` reste
// réservée aux sessions d'ici, c'est elle qui autorise les fermetures.
const closableShown = it => closable(it && it.kind === 'peer' ? { ...it, kind: 'open' } : it);
const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);
const gitOpen = new Set();          // sessions dont la liste des fichiers est dépliée (survit aux rafraîchissements)
// Lien « relire le diff » d'une session ouverte dont l'état git est lu (vue ?view=review) ; null sinon.
function rvLink(it) {
  if (it.kind !== 'open') return null;
  const top = it.git && it.git.top;
  const rv = el('a', null, T('relire le diff', 'review the diff')); rv.href = top ? routeUrl({ view: 'review', dir: top }) : '#';
  rv.title = top ? T('Ce que la branche a changé, fichier par fichier  ( v )', 'What the branch changed, file by file  ( v )')
    : T('État git pas encore lu : la relecture s’ouvre là où la session a écrit, ou sur sa pull request  ( v )', 'Git state not read yet: the review opens where the session wrote, or on its pull request  ( v )');
  rv.onclick = e => { e.preventDefault(); openReviewFor(it); }; return rv;
}
function gitBlock(it) {
  const box = el('div', 'gitbox'), g = it.git;
  const line = el('div', 'gl');
  // Session d'un autre poste : l'état git est celui que SON serveur a lu ; il ne se relit pas d'ici.
  const refresh = it.machine ? el('span', null, T('sur ' + it.machine, 'on ' + it.machine)) : el('a', null, T('actualiser', 'refresh')); if (!it.machine) refresh.href = '#';
  if (!it.machine) refresh.onclick = async e => { e.preventDefault(); try { await post('/api/git-refresh?pid=' + it.pid); say(T('lecture de l\'état git…', 'reading git status…')); } catch { say(T('échec de la demande', 'request failed')); } };
  if (!g) { line.append(el('span', null, T('Changements : ' + (it.gitDir ? 'pas encore lus (' + short(it.gitDir) + ')' : 'dossier inconnu') + ' · ', 'Changes: ' + (it.gitDir ? 'not read yet (' + short(it.gitDir) + ')' : 'unknown folder') + ' · ')), refresh); const rv0 = rvLink(it); if (rv0) line.append(' · ', rv0); box.append(line); return box; }
  if (!g.worktree) {
    line.append(el('span', 'gw', T('pas de worktree', 'no worktree')), T(' · aucun worktree existant dans ses dernières commandes (jamais créé, ou déjà purgé) : elle travaille dans la copie principale, partagée — ses changements n\'y sont pas isolables', ' · no existing worktree in its recent commands (never created, or already removed): it works in the main, shared checkout — its changes cannot be isolated there'));
    if (closableShown(it)) { const t = el('span', 'tag merged', closableText(it)); t.title = T('Inactive et PR mergée', 'Idle and PR merged'); line.append(t); }
    else { const ac = hostOf(it, data).autoClose, oc = outsideCloseLabel(ac && it.sessionId ? ac[it.sessionId] : null, data ? data.now : 0); if (oc) { const t = el('span', 'tag pending', oc); t.title = T('Réglage autoClose.outsideWorktreeAfterMinutes : reprenable depuis « Fermées »', 'Setting autoClose.outsideWorktreeAfterMinutes: reopenable from "Closed"'); line.append(t); } }
    const rv = rvLink(it); if (rv) line.append(' · ', rv);
    box.append(line); return box;
  }
  const w = el('span', 'gw', 'worktree ' + g.top.split(/[\\/]/).pop()); w.title = g.top + T('\nDéduit des dernières commandes de la session', '\nInferred from the session\'s recent commands'); line.append(w);
  line.append(' · ' + (g.branch && g.branch !== '(detached)' ? T('branche ', 'branch ') + g.branch : T('HEAD détaché', 'detached HEAD')));
  if (closableShown(it)) { const t = el('span', 'tag merged', closableText(it)); t.title = T('Inactive, rien à commiter ni à pousser, ' + (prMerged(it) ? 'PR mergée' : 'branche intégrée à ' + g.base), 'Idle, nothing to commit or push, ' + (prMerged(it) ? 'PR merged' : 'branch merged into ' + g.base)); line.append(t); }
  line.append(el('span', 'tag ' + (g.nFiles ? 'ko' : 'ok'), g.nFiles ? plural(g.nFiles, T('fichier non commité', 'uncommitted file'), T('fichiers non commités', 'uncommitted files')) : T('rien à commiter', 'nothing to commit')));
  if (g.upstream) { if (g.ahead) line.append(el('span', 'tag pending', plural(g.ahead, T('commit non poussé', 'unpushed commit'), T('commits non poussés', 'unpushed commits')))); else line.append(el('span', 'tag ok', T('tout est poussé', 'everything pushed'))); }
  else if (g.branch && g.branch !== '(detached)') line.append(el('span', 'tag pending', T('branche jamais poussée', 'branch never pushed')));
  if (g.behind) line.append(el('span', 'tag pending', plural(g.behind, T('commit distant à récupérer', 'remote commit to pull'), T('commits distants à récupérer', 'remote commits to pull'))));
  if (g.base && g.baseBehind) { const t = el('span', 'tag draft', T(g.baseBehind + ' de retard sur ' + g.base.replace('origin/', ''), g.baseBehind + ' behind ' + g.base.replace('origin/', ''))); t.title = T(g.baseAhead + ' commit(s) de la branche absents de ' + g.base, g.baseAhead + ' branch commit(s) not in ' + g.base); line.append(t); }
  box.append(line);
  const l2 = el('div', 'gl gl2');
  if (g.last) l2.append(T('dernier commit ' + g.last.h + ' « ' + g.last.s + ' » · il y a ' + ago(data.now - g.last.at) + ' · ', 'last commit ' + g.last.h + ' "' + g.last.s + '" · ' + ago(data.now - g.last.at) + ' ago · '));
  l2.append(T('lu il y a ' + ago(data.now - g.at) + ' · ', 'read ' + ago(data.now - g.at) + ' ago · '), refresh);
  const rv = rvLink(it); if (rv) l2.append(' · ', rv);
  box.append(l2);
  if (g.nFiles) {
    const d = el('details'); d.open = gitOpen.has(it.key); d.ontoggle = () => d.open ? gitOpen.add(it.key) : gitOpen.delete(it.key);
    d.append(el('summary', null, g.nFiles > g.files.length ? T(g.files.length + ' premiers fichiers sur ' + g.nFiles, 'first ' + g.files.length + ' files of ' + g.nFiles) : T('fichiers', 'files')));
    const ul = el('div', 'gfiles'); for (const f of g.files) { const r = el('div'); r.append(el('span', 'gk', GIT_KIND_EN[f.k] && LANG === 'en' ? GIT_KIND_EN[f.k] : f.k), f.p); ul.append(r); } d.append(ul); box.append(d);
  }
  return box;
}

// ── Gestes de la session (module « gestures » : /api/gestures, relu toutes les 60 s ; serveur : gestures.ts) ──
// Ce qu'une session a fait d'engageant dans les dernières 24 h (merger, déployer, envoyer…), lu dans le journal d'un
// outil du poste : fait d'elle-même, fait sur demande, ou refusé par l'outil.
let gestData = null, gestAsked = false;
const gesturesOff = () => !(data && data.modules && data.modules.gestures);
async function loadGestures() {
  if (gesturesOff()) { gestData = null; return; }
  if (document.visibilityState === 'hidden' && gestData) return;
  gestAsked = true;
  try { const r = await fetch('/api/gestures', { cache:'no-store' }); gestData = r.ok ? await r.json() : null; if (data) renderDetail(); } catch {}
}
// Les gestes d'une session de ce poste, du plus récent au plus ancien ; ceux faits sur demande et réussis sont
// laissés de côté : la liste dit ce que la personne n'a pas vu passer. PURE (testée).
function gesturesOf(it, G) {
  if (!it || it.machine || !it.sessionId || !G || !Array.isArray(G.entries)) return [];
  return G.entries.filter(g => g.session === it.sessionId && !(g.go && g.outcome === 'fait'));
}
// Ce qu'on dit d'un geste, et sa couleur. PURE (testée).
function gestureTag(g) {
  if (g.outcome === 'refusé') return { level: 'ko', text: T('refusé sans demande', 'refused, not asked for') };
  if (g.outcome === 'erreur') return { level: 'pending', text: g.go ? T('en échec', 'failed') : T('seule, en échec', 'on its own, failed') };
  return { level: 'ok', text: T('fait seule', 'done on its own') };
}
function gestBlock(it) {
  const list = gesturesOf(it, gestData); if (!list.length) return null;
  const box = el('div', 'envbox gestbox');
  for (const g of list.slice(0, 6)) {
    const line = el('div', 'gl'), x = gestureTag(g);
    line.append(el('span', 'gw', '🤝 ' + g.gesture));
    line.append(el('span', 'tag ' + x.level, x.text));
    line.append(' · ' + T('il y a ' + ago(data.now - g.at), ago(data.now - g.at) + ' ago'));
    if (g.detail) line.title = g.detail;
    box.append(line);
  }
  if (list.length > 6) { const more = el('div', 'gl gl2'); more.textContent = T('et ' + (list.length - 6) + ' autres dans les dernières 24 h', 'and ' + (list.length - 6) + ' more in the last 24 h'); box.append(more); }
  return box;
}

// ── Environnement de test de la branche (module « environments » : data.environments ; serveur : environments.ts) ──
// Ce que la session déclare utiliser (un emplacement ou un nom d'environnement, et ce qu'elle y teste) ; null sans
// déclaration ou pour une session d'un autre poste. PURE (testée).
function envUse(it, envs) {
  if (!it || it.machine || !it.sessionId || !envs || !Array.isArray(envs.uses)) return null;
  return envs.uses.find(u => u.session === it.sessionId) || null;
}
// Les environnements de la session : celui qu'elle déclare (par son nom, sinon par son emplacement) et ceux dont la
// branche est la sienne (état git lu, pas un HEAD détaché). Session de ce poste seulement : le relevé est celui de ce
// poste. PURE (testée).
function envsOf(it, envs) {
  if (!it || it.machine || !envs || !Array.isArray(envs.list)) return [];
  const b = it.git && it.git.branch, u = envUse(it, envs);
  const mine = e => !!b && b !== '(detached)' && e.branch === b;
  const used = e => !!u && (u.environment ? e.name === u.environment : !!u.slot && e.slot === u.slot);
  return envs.list.filter(e => used(e) || mine(e));
}
// Échéance d'un environnement : ce qu'on en dit et sa couleur (dépassée : rouge ; moins de 24 h : orange). null sans
// date. PURE (testée).
function envExpiry(e, now) {
  if (!e.expiresAt) return null;
  const left = e.expiresAt - now;
  if (left <= 0) return { level: 'ko', text: T('expiré depuis ' + ago(-left), 'expired ' + ago(-left) + ' ago') };
  return { level: left < 24 * 3600e3 ? 'pending' : 'ok', text: T('expire dans ' + ago(left), 'expires in ' + ago(left)) };
}
function envBlock(it) {
  const ev = data.environments, list = envsOf(it, ev), use = envUse(it, ev); if (!list.length && !use) return null;
  const box = el('div', 'envbox');
  for (const e of list) {
    const line = el('div', 'gl');
    const w = el('span', 'gw', '🧪 ' + e.name); w.title = T('Environnement de test de la branche ', 'Test environment of branch ') + e.branch; line.append(w);
    if (e.slot) line.append(' · slot ' + e.slot);
    const x = envExpiry(e, data.now);
    if (x) { const t = el('span', 'tag ' + x.level, x.text); t.title = new Date(e.expiresAt).toLocaleString(LOCALE); line.append(t); }
    if (ev.error) { const t = el('span', 'tag ko', T('relevé en échec', 'reading failed')); t.title = T('La commande du module « environments » a échoué : ce qui est affiché date du dernier relevé réussi', 'The command of the "environments" module failed: what is shown dates from the last successful reading'); line.append(t); }
    for (const l of e.links) { const a = el('a', null, (l.label || l.url.replace(/^https?:\/\//i, '')) + ' ↗'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; a.title = l.url; line.append(a); }
    for (const i of e.info) line.append(' · ' + i.label + T(' : ', ': ') + i.value);
    box.append(line);
    const l2 = el('div', 'gl gl2'), parts = [];
    if (e.owner) parts.push(T('monté par ', 'set up by ') + e.owner);
    if (e.createdAt) parts.push(T('créé il y a ' + ago(data.now - e.createdAt), 'created ' + ago(data.now - e.createdAt) + ' ago'));
    if (e.updatedAt) parts.push(T('déployé il y a ' + ago(data.now - e.updatedAt), 'deployed ' + ago(data.now - e.updatedAt) + ' ago'));
    if (ev.at) parts.push(T('lu il y a ' + ago(data.now - ev.at), 'read ' + ago(data.now - ev.at) + ' ago'));
    l2.textContent = parts.join(' · '); box.append(l2);
  }
  if (use) {
    if (!list.length) {
      const line = el('div', 'gl'); line.append(el('span', 'gw', '🧪 ' + (use.environment || 'slot ' + use.slot)));
      const t = el('span', 'tag ko', T('absent du relevé', 'not in the reading')); t.title = T('La session déclare cet environnement, mais le dernier relevé ne le contient pas (démonté, expiré, ou relevé pas encore fait)', 'The session declares this environment, but the last reading does not hold it (taken down, expired, or no reading yet)'); line.append(t);
      box.append(line);
    }
    if (use.note) {
      const line = el('div', 'gl'); line.textContent = '🎯 ' + use.note;
      line.title = T('Ce que la session dit tester, déclaré il y a ', 'What the session says it tests, declared ') + ago(data.now - use.at) + T('', ' ago');
      box.append(line);
    }
  }
  return box;
}

// ── Ménage : fermer d'un coup les sessions qui peuvent se fermer (le serveur revérifie la règle) ──
// La fermeture tourne EN FOND sur le serveur (jusqu'à 15 s par session) : la demande répond tout de suite, l'état
// publie l'avancement (`closing`) et la page annonce le résultat quand il arrive. Une seule fermeture groupée à la fois.
const closePick = new Map();        // clé -> coché ? (absent = coché)
let closingMany = false;            // demande en vol
let closeWatch = null;              // id de la fermeture de fond dont la page attend le résultat
const closeRunning = () => !!(data && data.closing && data.closing.running);
const closeSig = () => { const c = data && data.closing; return c ? c.id + ':' + c.running + ':' + c.settled : ''; };
// Libellé d'un bouton « Fermer la sélection » : l'avancement pendant une fermeture de fond. Pure.
function closeBtnLabel(c, idle) {
  if (c && c.running) return T('Fermeture en cours… ' + c.settled + '/' + c.total, 'Closing… ' + c.settled + '/' + c.total);
  return idle;
}
// Bilan d'une fermeture groupée terminée, en une ligne. Pure.
function closeSummary(r) {
  if (r.error) return T('fermeture groupée en échec : ', 'group close failed: ') + r.error;
  const closed = r.closed || [], skipped = r.skipped || [], forced = closed.filter(c => c.forced).length;
  return plural(closed.length, T('session fermée', 'session closed'), T('sessions fermées', 'sessions closed')) + (forced ? T(' (dont ' + forced + ' arrêtée(s) faute de réponse à /exit)', ' (' + forced + ' stopped, no answer to /exit)') : '') + (skipped.length ? T(' · ' + skipped.length + ' sautée(s)', ' · ' + skipped.length + ' skipped') : '');
}
// À chaque état : adopte une fermeture de fond en cours (page rechargée entre-temps), annonce celle qui vient de finir.
function followClose() {
  const c = data.closing; if (!c) return;
  if (c.running) { if (closeWatch === null) closeWatch = c.id; return; }
  if (closeWatch !== c.id || !c.result) return;
  closeWatch = null; say(closeSummary(c.result));
  if ((c.result.skipped || []).length) alertSkipped(c.result.skipped);
  loadClosed();
}
async function closeMany(list, rule) {
  if (closingMany || closeRunning()) return say(T('une fermeture groupée est déjà en cours', 'a group close is already running'));
  if (!list.length) return say(T('aucune session cochée', 'no session checked'));
  if (!await ask(T('Fermer ' + plural(list.length, 'session', 'sessions') + ' ?\n\n' + list.map(it => '• ' + label(it)).join('\n') + '\n\nChacune reçoit /exit (arrêtée si elle ne sort pas en 10 s). Les conversations restent reprenables depuis « Fermées » ; les worktrees ne sont pas touchés.', 'Close ' + plural(list.length, 'session', 'sessions') + '?\n\n' + list.map(it => '• ' + label(it)).join('\n') + '\n\nEach one gets /exit (stopped if it does not exit within 10 s). The conversations stay reopenable from "Closed"; worktrees are not touched.'), T('Fermer', 'Close'))) return;
  closingMany = true;
  try {
    const r = await (await fetch('/api/close-many', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ pids: list.map(it => it.pid), rule: rule || 'closable', async: true }) })).json();
    if (r.error) say(r.error);
    else { closeWatch = r.id; say(T('fermeture de ' + plural(list.length, 'session', 'sessions') + ' en cours, en fond — le bilan s’affichera ici', 'closing ' + plural(list.length, 'session', 'sessions') + ' in the background — the result will show here')); }
  } catch { say(T('échec de la demande', 'request failed')); }
  closingMany = false; tick();
}
// ── Relance groupée : fermer puis reprendre (--resume) les sessions « À traiter », « ⏳ Attente Teams » et « Inactives ».
// Le process redémarre pour de bon : compte changé, serveurs MCP à réinitialiser. Seule une session INACTIVE peut
// recevoir /exit : celle qui est bloquée sur un dialogue ou qui attend une commande en arrière-plan est annoncée, pas
// touchée. Les sessions au travail, les automates et les sessions fermées ne sont pas concernés. Pure.
function restartPlan(items) {
  const go = [], skip = [];
  for (const it of items) {
    if (it.kind !== 'open' || it.headless || !['waiting', 'ask', 'done', 'teams', 'idle'].includes(it.state)) continue;
    if (it.status === 'idle') go.push(it);
    else skip.push({ it, why: it.status === 'waiting' ? T('bloquée sur une question', 'waiting on a question') : it.status === 'shell' ? T('commande en arrière-plan en cours', 'background command running') : T('statut ', 'status ') + it.status });
  }
  return { go, skip };
}
const RESTART_GROUPS = [[T('À traiter', 'To handle'), ['waiting', 'ask', 'done']], [T('⏳ Attente Teams', '⏳ Waiting on Teams'), ['teams']], [T('Inactives', 'Idle'), ['idle']]];
const restartCounts = list => RESTART_GROUPS.map(([t, st]) => [t, list.filter(it => st.includes(it.state)).length]).filter(x => x[1]).map(x => x[0] + ' ' + x[1]).join(' · ');
// À relancer PLUS TARD, à la fin de leur tour (serveur : relaunch-later.ts) : les sessions d'ici, avec terminal, qui ne
// sont pas inactives — au travail, commande en arrière-plan, bloquées sur une question — et pas déjà demandées
// (`pending` : `relaunchLater` de l'état). Pure (testée).
function laterPlan(items, pending) {
  return items.filter(it => it.kind === 'open' && !it.headless && !!it.sessionId && it.status !== 'idle' && !(pending && pending[it.sessionId]));
}
const laterPending = () => { const p = (data && data.relaunchLater) || {}; return allItems().filter(it => it.kind === 'open' && it.sessionId && p[it.sessionId]).map(it => ({ it, why: p[it.sessionId].why || '' })); };
const formerItems = () => allItems().filter(it => it.kind === 'open' && !it.headless && it.formerAccount);
const restartSig = () => { const all = allItems(), p = restartPlan(all); return (canWrite ? 'w' : 'r') + (restartingMany ? '!' : '') + p.go.map(it => it.key + it.state).join(',') + '|' + p.skip.map(s => s.it.key).join(',')
  + '|' + laterPlan(all, data && data.relaunchLater).map(it => it.key).join(',') + '|' + laterPending().map(x => x.it.key + x.why).join(',') + '|' + formerItems().map(it => it.key + it.status).join(','); };
let restartingMany = false;
// `o.lead` : ce qui amène la question (compte changé), devant elle ; `o.only` : ne garder que ces sessions ;
// `o.later` : celles qui ne sont pas inactives sont demandées pour la fin de leur tour, dans la même question.
async function restartMany(o = {}) {
  if (restartingMany || !canWrite) return;
  const items = allItems().filter(o.only || (() => true));
  const late = o.later ? laterPlan(items, data && data.relaunchLater) : [], lateKeys = new Set(late.map(it => it.key));
  const plan = restartPlan(items), go = plan.go, skip = plan.skip.filter(s => !lateKeys.has(s.it.key));
  if (!go.length && !late.length) return say(T('aucune session à relancer', 'no session to restart'));
  const lateText = late.length ? T('\n\nÀ la fin de leur tour (' + late.length + ') :\n', '\n\nAt the end of their turn (' + late.length + '):\n') + late.map(it => '• ' + label(it)).join('\n')
    + T('\nLe serveur relance chacune dès qu’elle est au repos, sans autre question ; une demande est abandonnée après 12 h, et s’annule depuis la vue d’ensemble.', '\nThe server restarts each one as soon as it is idle, without asking again; a request is dropped after 12 h, and can be cancelled from the overview.') : '';
  if (!go.length) {
    if (!await ask((o.lead || '') + T('Relancer ' + plural(late.length, 'session', 'sessions') + ' à la fin de ' + (late.length > 1 ? 'leur' : 'son') + ' tour ?', 'Restart ' + plural(late.length, 'session', 'sessions') + ' at the end of ' + (late.length > 1 ? 'their' : 'its') + ' turn?') + lateText, T('Relancer en fin de tour', 'Restart at end of turn'))) return;
    return void restartLater(late, true);
  }
  if (!await ask((o.lead || '') + T('Relancer ' + plural(go.length, 'session', 'sessions') + ' ?\n\n', 'Restart ' + plural(go.length, 'session', 'sessions') + '?\n\n') + restartCounts(go)
    + T('\n\nChacune reçoit /exit puis reprend sa conversation (--resume), dans son onglet quand c’est possible, sinon dans un nouvel onglet. Le process redémarre : nouveau compte pris en compte, serveurs MCP réinitialisés. Une session dont l’invite porte un brouillon est laissée telle quelle.', '\n\nEach one gets /exit then resumes its conversation (--resume), in its own tab when possible, otherwise in a new tab. The process restarts: new account taken into account, MCP servers reset. A session with a draft in its prompt is left as it is.')
    + lateText + (skip.length ? T('\n\nNon relancée' + (skip.length > 1 ? 's' : '') + ' :\n', '\n\nNot restarted:\n') + skip.map(s => '• ' + label(s.it) + ' — ' + s.why).join('\n') : '')
    + T('\n\nDurée : environ ' + Math.round(20 + go.length * 1.5) + ' s.', '\n\nDuration: about ' + Math.round(20 + go.length * 1.5) + ' s.'), T('Relancer', 'Restart'))) return;
  if (late.length) await restartLater(late, true, true);
  restartingMany = true; say(T('relance de ' + plural(go.length, 'session', 'sessions') + '…', 'restarting ' + plural(go.length, 'session', 'sessions') + '…')); renderDetail(true);
  try {
    const r = await (await fetch('/api/relaunch-many', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ pids: go.map(it => it.pid) }) })).json();
    const tabs = r.relaunched.filter(x => !x.sameTab).length;
    say(plural(r.relaunched.length, T('session relancée', 'session restarted'), T('sessions relancées', 'sessions restarted')) + (tabs ? T(' (dont ' + tabs + ' dans un nouvel onglet)', ' (' + tabs + ' in a new tab)') : '') + (r.skipped.length ? T(' · ' + r.skipped.length + ' sautée(s)', ' · ' + r.skipped.length + ' skipped') : ''));
    if (r.skipped.length) alertSkipped(r.skipped);
  } catch { say(T('échec de la demande', 'request failed')); }
  restartingMany = false; tick(); loadClosed();
}
// Pose (`on`) ou retire la demande de relance à la fin du tour pour ces sessions (serveur : /api/relaunch-later).
async function restartLater(list, on, quiet) {
  if (!canWrite || !list.length) return;
  try {
    await (await fetch('/api/relaunch-later', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ ids: list.map(it => it.sessionId), on }) })).json();
    if (!quiet) say(on ? T(plural(list.length, 'session sera relancée', 'sessions seront relancées') + ' à la fin de ' + (list.length > 1 ? 'leur' : 'son') + ' tour', plural(list.length, 'session', 'sessions') + ' will restart at the end of ' + (list.length > 1 ? 'their' : 'its') + ' turn') : T('relance en fin de tour annulée', 'restart at end of turn cancelled'));
  } catch { say(T('échec de la demande', 'request failed')); }
  if (!quiet) tick();
}
function restartPanel() {
  if (!canWrite) return null;
  const all = allItems(), { go, skip } = restartPlan(all), late = laterPlan(all, data && data.relaunchLater), pend = laterPending(), former = formerItems();
  if (!go.length && !skip.length && !late.length && !pend.length) return null;
  const wrap = el('div');
  wrap.append(el('h2', null, T('Relancer les sessions — ', 'Restart sessions — ') + go.length));
  const act = el('div', 'actions');
  const b = el('button', 'primary', restartingMany ? T('Relance en cours…', 'Restarting…') : T('Relancer les ' + plural(go.length, 'session', 'sessions') + '…', 'Restart ' + plural(go.length, 'session', 'sessions') + '…')); b.disabled = restartingMany || !go.length;
  b.title = T('Ferme (/exit) puis reprend (--resume) les sessions « À traiter », « ⏳ Attente Teams » et « Inactives » : à faire après un changement de compte, ou pour réinitialiser les serveurs MCP. Les sessions au travail ne sont pas touchées.', 'Closes (/exit) then resumes (--resume) the "To handle", "⏳ Waiting on Teams" and "Idle" sessions: do it after an account change, or to reset the MCP servers. Working sessions are not touched.');
  b.onclick = () => void restartMany(); act.append(b);
  if (former.length) {                                     // restées sur l'ancien compte : celles-là seulement, inactives ou non
    const f = el('button', null, T('Restées sur l’ancien compte : ' + former.length + '…', 'Still on the former account: ' + former.length + '…')); f.type = 'button'; f.disabled = restartingMany;
    f.title = T('Ne relance que les sessions dont le process a démarré avant le changement de compte et qui n’ont pas retravaillé sous le nouveau : les inactives tout de suite, les autres à la fin de leur tour.', 'Restarts only the sessions whose process started before the account switch and that have not worked under the new one: the idle ones now, the others at the end of their turn.');
    f.onclick = () => void restartMany({ only: it => !!it.formerAccount, later: true }); act.append(f);
  }
  if (late.length) {
    const l = el('button', null, T('À la fin de leur tour : ' + late.length + '…', 'At the end of their turn: ' + late.length + '…')); l.type = 'button';
    l.title = T('Les sessions au travail, bloquées sur une question ou qui attendent une commande en arrière-plan : le serveur relance chacune dès qu’elle est au repos.', 'The sessions that are working, waiting on a question or on a background command: the server restarts each one as soon as it is idle.');
    l.onclick = () => void restartMany({ only: it => it.status !== 'idle', later: true }); act.append(l);
  }
  wrap.append(act);
  for (const p of pend) {                                  // demandes en attente : ce que chacune attend, et l'annuler
    const row = el('div', 'laterrow'), x = el('button', null, T('Annuler', 'Cancel')); x.type = 'button'; x.onclick = () => void restartLater([p.it], false);
    row.append(el('span', null, '↻ ' + label(p.it) + T(' — relance à la fin de son tour', ' — restart at the end of its turn') + (p.why ? ' (' + p.why + ')' : '')), x); wrap.append(row);
  }
  wrap.append(el('div', 'empty', (restartCounts(go) || T('aucune session inactive', 'no idle session')) + (skip.length ? T(' — ' + skip.length + ' laissée' + (skip.length > 1 ? 's' : ''), ' — ' + skip.length + ' left alone') + ' (' + skip.map(s => label(s.it) + T(' : ', ': ') + s.why).join(' ; ').slice(0, 240) + ')' : '')));
  return wrap;
}
// ── Ménage large : fermer d'un coup les sessions INACTIVES, même avec du travail en cours (la conversation reste
// reprenable, le worktree n'est pas touché). Cochées par défaut : inactives depuis au moins le seuil choisi. Le
// serveur revérifie seulement « inactive » (et une invite vide) au moment de fermer. ──
const IDLE_STEPS = [[1, '≥ 1 h'], [4, '≥ 4 h'], [24, '≥ 24 h'], [0, T('toutes', 'all')]];
let idleMinH = 4; try { const v = +localStorage.getItem('sd.idleMinH'); if (IDLE_STEPS.some(s => s[0] === v)) idleMinH = v; } catch {}
const idlePick = new Map();         // clé -> coché à la main (absent = selon le seuil)
const idleList = () => allItems().filter(it => it.kind === 'open' && !it.headless && it.status === 'idle').sort((a, b) => a.since - b.since);
const idleH = it => (data.now - it.since) / 3600000;
const idleChecked = it => idlePick.has(it.key) ? idlePick.get(it.key) : idleH(it) >= idleMinH;
const idleSig = () => idleMinH + ':' + idleList().map(it => it.key + (idlePick.has(it.key) ? (idlePick.get(it.key) ? '+' : '-') : '')).join(',');
function idleRisk(it) {
  const g = it.git, r = [];
  if (g && g.worktree) {
    if (g.nFiles) r.push(plural(g.nFiles, T('fichier non commité', 'uncommitted file'), T('fichiers non commités', 'uncommitted files')));
    if (g.upstream && g.ahead) r.push(plural(g.ahead, T('commit non poussé', 'unpushed commit'), T('commits non poussés', 'unpushed commits')));
    else if (!g.upstream && g.branch && g.branch !== '(detached)') r.push(T('branche jamais poussée', 'branch never pushed'));
  }
  if (it.prInfo && it.prInfo.state === 'OPEN') r.push(T('PR #' + it.pr + ' ouverte', 'PR #' + it.pr + ' open'));
  return r;
}
function idlePanel() {
  const list = idleList(); if (!list.length) return null;
  const wrap = el('div');
  const picked = list.filter(idleChecked);
  wrap.append(el('h2', null, T('Inactives — ' + list.length + ' · ' + picked.length + ' cochée' + (picked.length > 1 ? 's' : ''), 'Idle — ' + list.length + ' · ' + picked.length + ' checked')));
  const act = el('div', 'actions');
  for (const [h, lbl] of IDLE_STEPS) {
    const b = el('button', h === idleMinH ? 'primary' : null, lbl); b.title = h ? T('Cocher les sessions inactives depuis au moins ' + h + ' h', 'Check the sessions idle for at least ' + h + ' h') : T('Cocher toutes les sessions inactives', 'Check all idle sessions');
    b.onclick = () => { idleMinH = h; idlePick.clear(); try { localStorage.setItem('sd.idleMinH', String(h)); } catch {} renderDetail(true); };
    act.append(b);
  }
  const bc = el('button', 'primary', closeBtnLabel(data.closing, T('Fermer la sélection (' + picked.length + ')…', 'Close selection (' + picked.length + ')…'))); bc.disabled = closeRunning();
  bc.title = T('Ferme les sessions cochées (/exit, arrêt si elles ne sortent pas en 10 s) ; elles restent reprenables depuis « Fermées » ; les worktrees ne sont pas touchés', 'Closes the checked sessions (/exit, stopped if they do not exit within 10 s); they stay reopenable from "Closed"; worktrees are not touched');
  bc.onclick = () => closeMany(idleList().filter(idleChecked), 'idle');
  const bn = el('button', null, T('Décocher tout', 'Uncheck all')); bn.onclick = () => { list.forEach(it => idlePick.set(it.key, false)); renderDetail(true); };
  act.append(bc, bn); wrap.append(act);
  const box = el('div', 'notifs');
  for (const it of list) {
    const d = el('div', 'notif done pick');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = idleChecked(it); cb.onclick = e => e.stopPropagation();
    cb.onchange = () => { idlePick.set(it.key, cb.checked); renderDetail(true); };
    const risk = idleRisk(it);
    const nx = el('span', 'nx', (risk.length ? '⚠ ' + risk.join(' · ') : (closable(it) ? closableText(it) : T('rien en cours d’isolable', 'no isolated work in progress'))));
    d.append(cb, el('span', 'when', T('inactive ', 'idle ') + ago(data.now - it.since)), el('span', 'nt', label(it)), nx);
    d.title = T('Sélectionner la session', 'Select the session'); d.onclick = () => select(it.key, true); box.append(d);
  }
  wrap.append(box);
  return wrap;
}
// ── Propositions en attente : lancer d'un clic la même proposition 💡 dans plusieurs sessions (« go merge #12 »,
// « go merge #13 »…). Regroupées par texte, nombres ignorés ; le clic reste TON go : confirmation qui liste le texte
// exact de chaque session, puis un envoi par session, revérifié à l'écran par le serveur (/api/send, suggestion). ──
// Sessions de CE poste qui affichent une proposition et peuvent la recevoir, regroupées ; groupes les plus fournis
// d'abord, puis par texte. Pure.
function suggestGroups(items, write) {
  if (!write) return [];
  const norm = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').replace(/…$/, '').trim();
  const by = new Map();
  for (const it of items) {
    if (it.kind !== 'open' || it.headless || it.machine || !(it.status === 'idle' || it.status === 'shell') || typeof it.suggestion !== 'string' || !it.suggestion.trim()) continue;
    const k = norm(it.suggestion); if (!by.has(k)) by.set(k, { key: k, items: [] }); by.get(k).items.push(it);
  }
  return [...by.values()].map(g => ({ ...g, label: g.items.length > 1 ? g.key : g.items[0].suggestion })).sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key));
}
const suggestPick = new Map();      // clé de session -> cochée ? (absent = cochée)
let launchingMany = false;
const suggestSig = () => (launchingMany ? '!' : '') + suggestGroups(allItems(), canWrite).map(g => g.key + ':' + g.items.map(it => it.key + (suggestPick.get(it.key) === false ? '-' : '')).join(',')).join('|');
async function launchSuggestions(list) {
  if (launchingMany || !list.length) return;
  if (!await ask(T('Lancer la proposition dans ' + plural(list.length, 'session', 'sessions') + ' ?\n\n', 'Launch the suggestion in ' + plural(list.length, 'session', 'sessions') + '?\n\n') + list.map(it => '• ' + label(it) + ' — 💡 ' + it.suggestion).join('\n')
    + T('\n\nChaque proposition est relue à l’écran juste avant l’envoi : une session dont la proposition a changé est sautée.', '\n\nEach suggestion is checked again on screen just before sending: a session whose suggestion changed is skipped.'), T('Lancer', 'Launch'))) return;
  launchingMany = true; renderDetail(true);
  const failed = []; let ok = 0;
  for (const it of list) {
    say(T('lancement ' + (ok + failed.length + 1) + '/' + list.length + ' : « ' + label(it) + ' »…', 'launching ' + (ok + failed.length + 1) + '/' + list.length + ': "' + label(it) + '"…'));
    try {
      const r = await (await fetch(sx(it, '/api/send?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ text: it.suggestion, suggestion: true }) })).json();
      if (r.error) failed.push(label(it) + T(' : ', ': ') + r.error); else ok++;
    } catch { failed.push(label(it) + T(' : échec de la demande', ': request failed')); }
  }
  launchingMany = false;
  say(plural(ok, T('proposition lancée', 'suggestion launched'), T('propositions lancées', 'suggestions launched')) + (failed.length ? T(' · non lancée(s) : ', ' · not launched: ') + failed.join(' · ').slice(0, 260) : ''));
  tick();
}
function suggestPanel() {
  const groups = suggestGroups(allItems(), canWrite); if (!groups.length) return null;
  const n = groups.reduce((s, g) => s + g.items.length, 0);
  const wrap = el('div');
  wrap.append(el('h2', null, T('💡 Propositions en attente — ', '💡 Pending suggestions — ') + n));
  for (const g of groups) {
    const picked = g.items.filter(it => suggestPick.get(it.key) !== false);
    const act = el('div', 'actions');
    const b = el('button', 'primary', launchingMany ? T('Lancement en cours…', 'Launching…') : T('Lancer (' + picked.length + ')…', 'Launch (' + picked.length + ')…'));
    b.disabled = launchingMany || !picked.length;
    b.title = T('Tape la proposition dans chaque session cochée et l’envoie (revérifiée à l’écran juste avant)', 'Types the suggestion into each checked session and sends it (checked again on screen just before)');
    b.onclick = () => launchSuggestions(g.items.filter(it => suggestPick.get(it.key) !== false));
    act.append(el('span', 'stx', '💡 ' + g.label + (g.items.length > 1 ? ' × ' + g.items.length : '')), b); wrap.append(act);
    const box = el('div', 'notifs');
    for (const it of g.items) {
      const d = el('div', 'notif done pick');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = suggestPick.get(it.key) !== false; cb.onclick = e => e.stopPropagation();
      cb.onchange = () => { suggestPick.set(it.key, cb.checked); renderDetail(true); };
      d.append(cb, el('span', 'when', ago(data.now - it.since)), el('span', 'nt', label(it)), el('span', 'nx', g.items.length > 1 ? it.suggestion : ''));
      d.title = T('Sélectionner la session', 'Select the session'); d.onclick = () => select(it.key, true); box.append(d);
    }
    wrap.append(box);
  }
  return wrap;
}
function alertSkipped(sk) { console.log('[sessions] fermeture sautée :', sk); notice = null; setTimeout(() => say(sk.map(s => s.title + T(' : ', ': ') + s.why).join(' · ').slice(0, 300)), 5200); }

// ── Tableau par projet (▦) : une carte par PR (ou ticket HD, ou session), rangée dans la colonne la plus avancée
// de ses sessions. Livré = PR mergée ; à merger = PR ouverte prête ; en recette = un dev-deploy / env de branche
// lancé par la session ; en cours = brouillon, branche ou worktree ; à cadrer = rien de tout ça. ──
const STAGES = [['cadrer', T('À cadrer', 'To scope')], ['cours', T('En cours', 'In progress')], ['recette', T('En recette', 'In review')], ['merger', T('À merger', 'To merge')], ['livre', T('Livré · 7 j', 'Shipped · 7 d')]];
// Le titre (ai-title) est figé au PREMIER sujet de la session : une session qui a enchaîné plusieurs tickets garde
// « Remise parrainage… » alors qu'elle parle de HD-111111. Le serveur donne le dernier HD cité dans ses prompts
// tapés (topicHd, absent si c'est déjà celui du 1er message) : on l'affiche « → HD-… » à côté du titre quand le titre ne le cite pas déjà.
const driftHd = it => it.topicHd && !String(it.title || '').toUpperCase().includes(it.topicHd) ? it.topicHd : null;
const driftTag = it => { const h = driftHd(it); if (!h) return null; const t = el('span', 'tag drift', '→ ' + h); t.title = T('Dernier ticket cité dans cette session : le titre décrit son premier sujet', 'Last ticket mentioned in this session: the title describes its first topic'); return t; };
const hdOf = it => { const m = [it.title, it.name, ...(it.prompts || []).map(p => p.text)].join(' ').match(/HD-\d{6}/i); return m ? m[0].toUpperCase() : null; };
function stageOf(it) {
  const p = it.pr && it.prInfo ? it.prInfo : null;
  if (p && p.state === 'MERGED') return 'livre';
  if (p && p.state === 'CLOSED') return null;               // PR fermée sans merge : abandonnée
  if (it.recette) return 'recette';
  if (p && !p.draft) return 'merger';
  if (it.pr || it.wt || (it.git && it.git.worktree)) return 'cours';
  return 'cadrer';
}
let boardMode = false, mosaicMode = false;   // mosaicMode : vue « Mosaïque », plus bas
function openBoard() { mosaicMode = false; findMode = false; newMode = false; bcMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); boardMode = true; setPane(true); renderList(); renderDetail(true); }
function closeBoard() { boardMode = false; setPane(false); renderDetail(true); }
function boardCards() {
  const week = data.now - 7 * 86400000;
  // Ouvertes (hors automates) ; fermées seulement si elles portent une PR ou une recette (sinon : vieilles conversations).
  const its = allItems().filter(it => !it.hidden && !it.headless && (it.kind === 'open' || it.pr || it.recette));
  const cards = new Map();
  for (const it of its) {
    const st = stageOf(it); if (!st) continue;
    if (st === 'livre' && it.since < week) continue;
    const hd = hdOf(it), key = it.pr ? 'pr' + it.pr : hd ? hd : it.key;
    let c = cards.get(key); if (!c) cards.set(key, c = { key, hd, pr: it.pr, prUrl: it.prUrl, items: [], stage: st });
    c.items.push(it); if (!c.hd) c.hd = hd;
    if (STAGES.findIndex(s => s[0] === st) > STAGES.findIndex(s => s[0] === c.stage)) c.stage = st;
  }
  for (const c of cards.values()) { c.items.sort((a, b) => (b.kind === 'open') - (a.kind === 'open') || b.since - a.since); c.lead = c.items[0]; c.at = Math.max(...c.items.map(i => i.since)); }
  return [...cards.values()];
}
function renderBoard(force) {
  const main = $('main'); const cards = boardCards();
  const sig = cards.map(c => c.key + ':' + c.stage + ':' + c.items.map(i => i.key + i.state).join(',')).join('|');
  if (!force && detailKey === '__board__' && main.dataset.sig === sig) return;
  detailKey = '__board__'; main.dataset.sig = sig; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Tableau par projet', 'Board by project')),
              el('div', 'meta', T('Une carte par PR (à défaut par ticket HD, sinon par session), dans la colonne la plus avancée de ses sessions. Sessions fermées : seulement celles qui ont une PR ou une recette ; livré : 7 derniers jours. Clic : ouvrir la session.', 'One card per PR (otherwise per ticket, otherwise per session), in the most advanced column of its sessions. Closed sessions: only those with a PR or a review; shipped: last 7 days. Click: open the session.')));
  const board = el('div', 'board');
  for (const [k, title] of STAGES) {
    const col = el('div', 'bcol'); const list = cards.filter(c => c.stage === k).sort((a, b) => b.at - a.at);
    col.append(el('div', 'bhead', title + ' · ' + list.length));
    for (const c of list) {
      const it = c.lead, card = el('div', 'bcard ' + it.state);
      const t = el('div', 'bt'); t.append(el('span', 'dot'), ' ', label(it)); card.append(t);
      const m = el('div', 'bm');
      if (c.hd) m.append(el('span', 'tag', c.hd));
      if (c.pr) { const a = prLink(it); if (a) m.append(a); prTags(it).forEach(x => m.append(x)); const dt = deployTag(it); if (dt) m.append(dt); }
      if (closable(it)) m.append(el('span', 'tag merged', closableText(it)));
      card.append(m);
      const open = c.items.filter(i => i.kind === 'open').length;
      card.append(el('div', 'bs', (open ? plural(open, T('session ouverte', 'open session'), T('sessions ouvertes', 'open sessions')) : T('fermée', 'closed')) + (c.items.length > open && open ? T(' · ' + (c.items.length - open) + ' fermée(s)', ' · ' + (c.items.length - open) + ' closed') : '') + ' · ' + LABEL[it.state] + ' · ' + T('il y a ' + ago(data.now - c.at), ago(data.now - c.at) + ' ago')));
      card.title = c.items.map(i => '• ' + label(i) + ' — ' + LABEL[i.state]).join('\n');
      card.onclick = () => select(it.key, true);
      col.append(card);
    }
    if (!list.length) col.append(el('div', 'empty', '—'));
    board.append(col);
  }
  main.append(board);
}

// ── Mosaïque (⊞, ?view=mosaic) : tout ce qui ATTEND l'utilisateur, en tuiles, sur toute la fenêtre (la colonne de liste
// est masquée) — faite pour une fenêtre posée sur un autre écran. Sessions « À traiter », demandes du lanceur « à toi »,
// conversations Teams « à toi de répondre » (ces deux-là seulement si leur module est actif). Une tuile est un résumé
// tiré de l'état déjà reçu : aucune lecture d'écran. Afficher une tuile ne marque rien lu : « Vu », ou l'ouverture du
// détail. Lot 1 du cadrage de la vue (dossier docs/).
// mosaicTiles est PURE (testée par server/test/mosaic-page.test.ts) : éléments de la liste + lignes des conversations →
// tuiles ordonnées. Ordre STABLE : sessions, puis lanceur, puis Teams ; dans chaque sorte, la plus ancienne attente en
// premier — une tuile qui arrive ne déplace pas celles de sa sorte déjà affichées.
function mosaicTiles(items, chats, now) {
  const todo = ['waiting', 'ask', 'done'], rank = { session: 0, run: 1, chat: 2 }, out = [];
  for (const it of items || []) {
    if (!it || it.hidden) continue;
    if (it.kind === 'run') { if (it.todo) out.push({ kind:'run', key: it.key, state: it.todo.kind === 'refused' ? 'waiting' : 'ask', since: it.since || (it.run && it.run.at) || now, pill: it.todo.text, text: '', it }); }
    else if ((it.kind === 'open' || it.kind === 'peer') && todo.includes(it.state)) out.push({ kind:'session', key: it.key, state: it.state, since: it.since || now, pill: '', text: String(it.reply || '').trim(), it });
  }
  for (const r of chats || []) if (r && r.ball === 'reply') out.push({ kind:'chat', key:'chat:' + r.chatId, state:'ask', since: r.lastAt || now, pill: '', text: String(r.excerpt || '').trim(), row: r });
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.since - b.since || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
// ── Filtre par sorte et tri, dans la barre du haut (#mflt, qui ne défile pas). Retenus dans ce navigateur.
// mosaicArrange et mosaicKindsToggle sont PURES (testées par server/test/mosaic-page.test.ts).
// Tuiles de mosaicTiles → celles à afficher. `kinds` : sortes gardées (vide = toutes ; une sorte inconnue ne filtre
// rien). `sort` : 'kind' (l'ordre de mosaicTiles), 'old' (la plus ancienne attente d'abord, sortes mêlées), 'new' (la
// plus récente d'abord).
function mosaicArrange(tiles, kinds, sort) {
  const all = tiles || [], keep = (kinds || []).filter(k => ['session', 'run', 'chat'].includes(k));
  const out = keep.length ? all.filter(t => keep.includes(t.kind)) : all.slice();
  const tie = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  if (sort === 'old') out.sort((a, b) => a.since - b.since || tie(a, b));
  else if (sort === 'new') out.sort((a, b) => b.since - a.since || tie(a, b));
  return out;
}
// Clic sur le compteur d'une sorte : elle entre dans le filtre ou en sort ; toutes les sortes offertes cochées = aucun filtre.
function mosaicKindsToggle(kinds, kind, offered) {
  const cur = (kinds || []).filter(k => offered.includes(k)), next = cur.includes(kind) ? cur.filter(k => k !== kind) : cur.concat([kind]);
  return next.length >= offered.length ? [] : offered.filter(k => next.includes(k));
}
const MOSAIC_VIEW_KEY = 'sd.mosaicView', MOSAIC_SORTS = ['kind', 'old', 'new'];
let mosaicView = { kinds: [], sort: 'kind' };
try { const o = JSON.parse(localStorage.getItem(MOSAIC_VIEW_KEY) || '{}'); if (o && Array.isArray(o.kinds)) mosaicView.kinds = o.kinds.filter(k => typeof k === 'string'); if (o && MOSAIC_SORTS.includes(o.sort)) mosaicView.sort = o.sort; } catch {}
function mosaicViewSet(v) {
  mosaicView = { ...mosaicView, ...v };
  try { localStorage.setItem(MOSAIC_VIEW_KEY, JSON.stringify(mosaicView)); } catch {}
  if (mosaicMode && data) renderMosaic();
}
// La barre : un bouton par sorte (son compteur ; enfoncé = dans le filtre), les sessions au travail, le tri. Construite
// une fois par ouverture, puis mise à jour en place : la refaire à chaque tour refermerait la liste du tri sous la souris.
function mosaicBar(force) {
  const box = $('mflt');
  if (force || !box.firstChild) {
    box.replaceChildren();
    for (const k of ['session', 'run', 'chat']) { const b = el('button', 'mfk'); b.dataset.kind = k; b.onclick = () => mosaicViewSet({ kinds: mosaicKindsToggle(mosaicView.kinds, k, mosaicKinds()) }); box.append(b); }
    // Libellés courts : la liste fermée affiche l'option choisie, et elle doit tenir dans la barre d'un téléphone.
    const sel = el('select', 'mfsort'); sel.title = T('Ordre des tuiles. Par sorte : sessions, puis demandes du lanceur, puis conversations ; dans chacune, la plus ancienne attente d’abord', 'Order of the tiles. By kind: sessions, then launcher requests, then conversations; in each, the longest wait first');
    for (const [v, fr, en] of [['kind', 'Tri : par sorte', 'Sort: by kind'], ['old', 'Tri : plus ancienne d’abord', 'Sort: longest wait first'], ['new', 'Tri : plus récente d’abord', 'Sort: most recent first']]) { const o = el('option', null, T(fr, en)); o.value = v; sel.append(o); }
    sel.onchange = () => mosaicViewSet({ sort: sel.value });
    // Sur téléphone, seul « ⇅ » se voit (.mfsi) : la liste, transparente, le recouvre et s'ouvre au toucher.
    const sw = el('span', 'mfsortw'); sw.append(el('span', 'mfsi', '⇅'), sel);
    box.append(el('span', 'mfbusy'), sw);
  }
  return box;
}
// Les sortes que cette page peut afficher : les sessions, et celles des modules actifs.
const mosaicKinds = () => ['session'].concat(launcherOff() ? [] : ['run'], chatsOff() ? [] : ['chat']);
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
  try { localStorage.setItem(RUN_SEEN_KEY, JSON.stringify(keep)); } catch {}
  runSeenChanged();
}
// Remettre une demande écartée parmi celles qui t'attendent.
function runUndismiss(it) {
  const seen = runSeenRead(); delete seen[it.key];
  try { localStorage.setItem(RUN_SEEN_KEY, JSON.stringify(seen)); } catch {}
  runSeenChanged();
}
function runSeenChanged() { if (!data) return; if (mosaicMode) renderMosaic(); else { renderList(); if (launchMode) renderLauncher(); } }
// Écartée dans une autre fenêtre (la mosaïque sur l'autre écran) : la retirer ici aussi.
addEventListener('storage', e => { if (e.key === RUN_SEEN_KEY) runSeenChanged(); });
let mosaicBack = false, mosaicChatsAt = null, mosaicChatsTry = 0;
const mosaicNodes = new Map();   // clé → { sig, node } : une tuile inchangée garde son nœud (et son défilement)
function openMosaic() { findMode = false; newMode = false; bcMode = false; boardMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); mosaicBack = false; mosaicMode = true; setPane(true); renderList(); renderDetail(true); if (winChan) winChan.postMessage({ t:'hello' }); }
function closeMosaic() { mosaicMode = false; setPane(false); renderDetail(true); }
// Quitter le détail d'une session : retour à la mosaïque si c'est une tuile qui l'avait ouvert, sinon à la vue d'ensemble.
function leaveDetail() { if (mosaicBack) openMosaic(); else select(null); }
// Conversations Teams : relues quand le veilleur a refait sa liste (data.teams.conversations.at), sans ouvrir l'écran 💬.
// Un échec se retente au bout de 30 s, pas à chaque tour de 2 s.
async function mosaicChats() {
  const c = data && data.teams && data.teams.conversations;
  if (!c || mosaicChatsAt === c.at || Date.now() - mosaicChatsTry < 30000) return;
  mosaicChatsTry = Date.now();
  try { const r = await fetch('/api/teams-conversations', { cache:'no-store' }); if (!r.ok) return; chatsData = await r.json(); mosaicChatsAt = c.at; mosaicChatsTry = 0; if (mosaicMode) renderMosaic(); } catch {}
}
async function mosaicSeen(it) {
  try { await post(sx(it, '/api/ack?id=' + it.sessionId)); tick(); } catch { say(T('échec de la demande', 'request failed')); }
}
// ── Message EN ENTIER dans une tuile. L'état ne porte que la FIN de la dernière réponse (900 caractères, précédés de
// « … ») et la tuile plafonne sa hauteur : « Tout le message » affiche le message entier dans cette même hauteur, qui
// défile depuis le début, et, si la réponse est coupée, la relit dans la conversation (/api/transcript, déjà ouverte à
// distance et relayée entre postes). Rien n'est lu sans ce clic.
// Une tuile dépliée le reste tant que la session est dans la mosaïque ; une nouvelle réponse est relue.
// Une tuile Teams se déplie de même, sans lecture : la ligne de la conversation porte déjà le message (4 000 caractères).
// mosaicCut et mosaicWhole sont PURES (testées par server/test/mosaic-page.test.ts).
const mosaicFull = new Map();   // clé de la tuile (session ou conversation Teams) → { of: fin affichée quand on a lu, text: message entier ou null, busy, err }
function mosaicCut(text) {
  return text.length > 900 && text.startsWith('… ');
}
// Le message entier = le dernier texte de la session qui FINIT comme la fin affichée ; null si aucun (conversation
// plus récente que l'état, message de plus de 30 000 caractères, que /api/transcript coupe).
function mosaicWhole(items, text) {
  const tail = text.replace(/^… /, '');
  for (let i = (items || []).length - 1; i >= 0; i--) {
    const m = items[i], full = m && m.r === 'assistant' ? String(m.t || '').trim() : '';
    if (full && full.endsWith(tail)) return full;
  }
  return null;
}
async function mosaicReadFull(t) {
  const st = { of: t.text, text: null, busy: t.kind === 'session' && mosaicCut(t.text), err: false }; mosaicFull.set(t.key, st);
  if (!st.busy) return;
  try {
    const res = await fetch(sx(t.it, '/api/transcript?id=' + encodeURIComponent(t.it.sessionId)), { cache:'no-store' }), r = await res.json();
    st.text = res.ok ? mosaicWhole(r.items, t.text) : null;
  } catch {}
  st.busy = false; st.err = st.text == null;
  if (mosaicFull.get(t.key) === st && mosaicMode) renderMosaic();
}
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
function mosaicTile(t) {
  const node = el('div', 'mtile ' + t.state + ' k-' + t.kind), head = el('div', 'mth'), title = el('div', 'mtt'), sub = el('div', 'mts'), bs = el('div', 'mtb');
  title.append(el('span', 'dot'), ' ');
  if (t.kind === 'chat') {
    const r = t.row;
    title.append((CHAT_ICON[r.type] || '💬') + ' ' + (r.label || T('(chat sans nom)', '(unnamed chat)')));
    sub.append(el('span', 'todo', T('💬 À toi de répondre', '💬 Your turn to reply')), ' ', el('span', 'mwhen'));
    const fu = mosaicFull.get(t.key), body = el('div', 'mbody plain', (r.lastFrom ? r.lastFrom + T(' : ', ': ') : '') + (t.text || '—'));
    const more = el('button', 'mmore', fu ? T('▴ Réduire', '▴ Collapse') : T('▾ Tout le message', '▾ Whole message'));
    more.title = fu ? T('Revenir au début du message', 'Back to the start of the message') : T('Afficher le message en entier dans la tuile', 'Show the whole message in the tile');
    more.onclick = e => { e.stopPropagation(); if (fu) mosaicFull.delete(t.key); else void mosaicReadFull(t); renderMosaic(); };
    if (fu) node.classList.add('full');
    node.append(head, body, more);
    requestAnimationFrame(() => { more.hidden = !(fu || body.scrollHeight > body.clientHeight + 1); });   // rien de caché : pas de bouton
    node.title = T('Clic : ouvrir les conversations Teams', 'Click: open the Teams conversations');
  } else if (t.kind === 'run') {
    const it = t.it;
    title.append('🤖 ' + label(it));
    sub.append(el('span', 'todo ' + it.todo.kind, t.pill), ' ', el('span', 'mwhen'));
    const body = el('div', 'mbody mrun'), r = it.run, vw = viewOf(it), wait = requestWait(it);
    // Où en est la demande, comme en tête du détail : conclusion du diagnostic, PR, livraison.
    const withPr = it.pr ? it : (it.runs || []).find(x => x.pr);
    const ds = closedOf(it) === 'dropped' ? null : deliveryState(vw.band, vw.stage, withPr ? withPr.pr : null, pendingDelivery(it.runs, wait), vw.fixKinds);
    if (ds) body.append(el('div', 'dstate ' + ds.look, ds.text));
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
  } else {
    const it = t.it;
    if (it.fav) title.append(el('span', 'star', '★ '));
    title.append(label(it));
    if (it.machine) title.append(' ', el('span', 'tag', '🖧 ' + it.machine));
    sub.append(LABEL[t.state] + (it.waitingFor ? ' · ' + it.waitingFor : '') + ' · ', el('span', 'mwhen'));
    if (mcpDownTag(it.mcpDown)) { const x = el('span', 'tag mcpdown', mcpDownTag(it.mcpDown)); x.title = it.mcpDown.join('\n') + '\n\n' + MCP_DOWN_HINT(); sub.append(' ', x); }
    { const x = browserTagEl(it, 'tag'); if (x) sub.append(' ', x); }
    { const x = accountTagEl(it, 'tag'); if (x) sub.append(' ', x); }
    const fu = mosaicFull.get(t.key);
    const body = t.text ? mdBody('mbody', (fu && fu.text) || t.text, it) : el('div', 'mbody plain', T('(pas de message)', '(no message)'));
    node.append(head, body);
    const more = el('button', 'mmore', fu ? T('▴ Réduire', '▴ Collapse') : T('▾ Tout le message', '▾ Whole message'));
    more.title = fu ? T('Revenir à la fin du message', 'Back to the end of the message') : T('Afficher le message en entier dans la tuile', 'Show the whole message in the tile');
    more.onclick = e => { e.stopPropagation(); if (fu) mosaicFull.delete(t.key); else void mosaicReadFull(t); renderMosaic(); };
    if (fu) node.classList.add('full');
    if (fu && fu.busy) node.append(el('div', 'mnote ok', T('Lecture du message entier…', 'Reading the whole message…')));
    if (fu && fu.err) node.append(el('div', 'mnote', T('Début du message introuvable dans la conversation — clic sur la tuile pour la lire dans le détail.', 'Start of the message not found in the conversation — click the tile to read it in the detail.')));
    if (t.text) node.append(more);
    if (t.state === 'waiting') node.append(mosaicDialogBox(it, mosaicDlg.get(t.key)));
    if (mosaicCanReply(it, canWrite)) {
      const sug = suggestionOf(it, it.suggestion || null);
      if (sug) node.append(mosaicSuggestBox(it, sug));
      const open = mosaicReplying.has(it.key), b = el('button', open ? 'on' : null, T('Répondre', 'Reply'));
      b.title = open ? T('Refermer la zone de réponse (le brouillon est gardé)', 'Close the reply box (the draft is kept)') : T('Écrire une réponse à cette session, ici', 'Write a reply to this session, here');
      b.onclick = e => { e.stopPropagation(); open ? mosaicReplying.delete(it.key) : mosaicReplying.add(it.key); mosaicNodes.delete(it.key); renderMosaic(); if (!open) { const ta = mosaicArea(it.key); if (ta) ta.focus(); } };
      bs.append(b);
      if (open) node.append(mosaicReplyBox(it));
    }
    if (canWrite && it.done) { const b = el('button', null, T('Vu', 'Seen')); b.title = T('Marquer cette session comme lue : elle quitte la mosaïque', 'Mark this session as read: it leaves the mosaic'); b.onclick = e => { e.stopPropagation(); b.disabled = true; mosaicSeen(it); }; bs.append(b); }
    node.title = T('Clic : ouvrir la session', 'Click: open the session');
    requestAnimationFrame(() => {
      body.scrollTop = fu ? 0 : body.scrollHeight;   // repliée : la FIN de la réponse, c'est là qu'est la question ; dépliée : le début, qu'on a demandé à lire
      more.hidden = !(fu || mosaicCut(t.text) || body.scrollHeight > body.clientHeight + 1);   // rien de caché : pas de bouton
    });
  }
  head.append(title, sub); if (bs.firstChild) head.append(bs);
  node.onclick = e => {
    if (e.target.closest('a, button:not(.off), .mreply, .msug') || String(getSelection())) return;   // un lien, un bouton actif, une sélection en cours : pas une ouverture (une option grisée, si : elle mène au détail)
    mosaicSend(t.kind === 'chat' ? { view:'chats' } : { sel: t.key });
  };
  return node;
}
// ── Deux fenêtres qui se parlent (BroadcastChannel : même origine, donc même serveur ; rien ne passe par le serveur).
// La mosaïque sur un écran, la page habituelle sur l'autre : un clic sur une tuile ouvre le détail DANS LA PAGE
// HABITUELLE. La mosaïque demande (« ask »), chaque page habituelle visible s'offre (« offer ») avec l'heure de son
// dernier focus, la mosaïque choisit et confie (« go ») ; sans offre sous 150 ms, elle ouvre elle-même. Chaque page
// habituelle annonce aussi ce qu'elle montre (« sel ») : la mosaïque repère la tuile déjà ouverte de l'autre côté.
// mosaicPick et winOpenKeys sont PURES (testées par server/test/mosaic-page.test.ts).
// Offres reçues → la fenêtre qui prend : celle qui a eu le focus en dernier (à égalité, la plus petite clé) ; null sans offre.
function mosaicPick(offers) {
  let best = null;
  for (const o of offers || []) if (o && o.win && (!best || (o.focusAt || 0) > (best.focusAt || 0) || ((o.focusAt || 0) === (best.focusAt || 0) && o.win < best.win))) best = o;
  return best ? best.win : null;
}
// Annonces des autres fenêtres → les clés qu'elles montrent EN CE MOMENT (une annonce de plus de 7 s ne compte plus :
// fenêtre fermée sans prévenir, ou onglet caché dont la boucle est suspendue).
function winOpenKeys(entries, now) {
  const out = new Set();
  for (const e of entries || []) if (e && e.key && now - e.at < 7000) out.add(e.key);
  return out;
}
const MOSAIC_WIN = 'sd-mosaic';
const WIN_ID = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const winChan = typeof BroadcastChannel === 'function' ? new BroadcastChannel('sd.windows') : null;
const winOpen = new Map();   // autre fenêtre → { key, at } : ce qu'elle montre
const winMosaics = new Map();   // autre fenêtre en mosaïque → date de sa dernière annonce
let winMosaicSaid = false;
let winFocusAt = document.hasFocus() ? Date.now() : 0, winAsk = null, winSeq = 0, winSaid = null;
addEventListener('focus', () => { winFocusAt = Date.now(); });
function winAnnounce() {
  if (!winChan) return;
  // Une mosaïque se dit à chaque tour (l'annonce expire en face au bout de 7 s) et dit quand elle cesse : les pages
  // habituelles réduisent leur colonne de liste tant qu'une mosaïque est ouverte ailleurs (applyRail).
  if (mosaicMode) winChan.postMessage({ t:'mosaic', win: WIN_ID, on: true }); else if (winMosaicSaid) winChan.postMessage({ t:'mosaic', win: WIN_ID, on: false });
  winMosaicSaid = mosaicMode;
  const key = mosaicMode ? null : selected || null;
  if (key === null && winSaid === null) return;   // rien à redire ; une sélection, elle, se redit à chaque tour (elle expire en face)
  winSaid = key; winChan.postMessage({ t:'sel', win: WIN_ID, key });
}
function mosaicNote(text) { const n = $('main').querySelector('.mnotice'); if (!n) return; n.textContent = text; setTimeout(() => { if (n.textContent === text) n.textContent = ''; }, 4000); }
// Ouvrir ce que montre une tuile : dans la page habituelle d'une autre fenêtre s'il y en a une, sinon ici.
function mosaicSend(target) {
  const here = () => { if (target.view === 'chats') openChats(); else { select(target.sel, true); mosaicBack = true; } };
  if (!winChan) { here(); return; }
  const id = WIN_ID + ':' + (++winSeq); winAsk = { id, offers: [] };
  winChan.postMessage({ t:'ask', id });
  setTimeout(() => {
    const a = winAsk; if (!a || a.id !== id) return;   // un autre clic a pris la suite
    winAsk = null;
    const win = mosaicPick(a.offers);
    if (!win) { here(); return; }
    winChan.postMessage({ t:'go', id, win, target });
    mosaicNote(T('Ouvert dans l’autre fenêtre.', 'Opened in the other window.'));
  }, 150);
}
if (winChan) winChan.onmessage = e => {
  const m = e.data; if (!m || typeof m !== 'object') return;
  if (m.t === 'ask') { if (!mosaicMode && document.visibilityState === 'visible') winChan.postMessage({ t:'offer', id: m.id, win: WIN_ID, focusAt: winFocusAt }); }
  else if (m.t === 'offer') { if (winAsk && winAsk.id === m.id) winAsk.offers.push({ win: String(m.win), focusAt: Number(m.focusAt) || 0 }); }
  else if (m.t === 'go') { if (m.win === WIN_ID && !mosaicMode && m.target) { if (m.target.view === 'chats') openChats(); else if (typeof m.target.sel === 'string') select(m.target.sel, true); } }
  else if (m.t === 'sel') { if (m.key) winOpen.set(String(m.win), { key: String(m.key), at: Date.now() }); else winOpen.delete(String(m.win)); if (mosaicMode && data) renderMosaic(); }
  else if (m.t === 'mosaic') { if (m.on) winMosaics.set(String(m.win), Date.now()); else winMosaics.delete(String(m.win)); applyRail(); }
  else if (m.t === 'hello') { winSaid = null; winAnnounce(); for (const [k, v] of draftEntries(sessionStorage)) winChan.postMessage({ t:'draft', key: k, text: v }); }
  else if (m.t === 'runs') runsHeard(m);
  else if (m.t === 'draft') { if (typeof m.key === 'string' && typeof m.text === 'string' && m.text.length <= 20000) draftHeard(m.key, m.text); }
};
// Ce qu'une fenêtre vient de FAIRE sur une demande du lanceur (ordre, carte répondue, consigne, réglage), ou de LIRE
// de nouveau, dit aux autres : elles relisent tout de suite au lieu d'attendre leur tour de 30 s, et retiennent ce que
// seule la page sait — le feu vert tout juste donné (goHeld), la carte tout juste répondue. runsNews est PURE (testée
// par server/test/mosaic-page.test.ts) : message reçu → ce qu'il faut en retenir, null s'il n'est pas lisible.
//   hd : la demande · held : le run de tête au moment du feu vert · card : la carte répondue · watch : suivre de près
function runsNews(m) {
  if (!m || typeof m !== 'object' || m.t !== 'runs') return null;
  const hd = /^[0-9]{1,9}$/.test(String(m.hd)) ? String(m.hd) : null, str = v => hd && typeof v === 'string' && v && v.length <= 300 ? v : null;
  const card = hd && m.card && typeof m.card === 'object' && m.card.id != null && String(m.card.id).length <= 100 ? m.card : null;
  return { hd, held: str(m.held), card, watch: !!hd && m.watch === true };
}
function runsTell(m) { if (winChan) winChan.postMessage({ t:'runs', ...m }); }
function runsHeard(m) {
  const n = runsNews(m); if (!n || launcherOff()) return;
  if (n.held) goHeld.set(n.hd, n.held);
  if (n.card) {
    answeredCards.set(n.hd, [n.card].concat(answeredFor(n.hd).filter(c => String(c.id) !== String(n.card.id)))); cardFresh = null; delete hdInfo[n.hd];
    if (runData) runData.cards = (runData.cards || []).filter(c => !(String(c.hd) === n.hd && String(c.id) === String(n.card.id)));
  }
  if ((n.held || n.card) && data) { renderList(); renderDetail(); }
  // Comme la fenêtre qui a agi : une carte répondue se relit 3 s plus tard, un ordre tout de suite puis de près.
  if (n.card) setTimeout(() => loadRuns(true), 3000);
  else loadRuns(true).then(() => { if (n.watch) watchOrder(n.hd); });
}
addEventListener('pagehide', () => { if (winChan) { winChan.postMessage({ t:'sel', win: WIN_ID, key: null }); if (winMosaicSaid) winChan.postMessage({ t:'mosaic', win: WIN_ID, on: false }); } });
// ── Colonne de liste RÉDUITE en bande étroite. Automatique : réduite tant qu'une mosaïque est ouverte dans une autre
// fenêtre (c'est elle qui montre ce qui attend ; la colonne ne sert plus qu'à retrouver une session). Le bouton « « » /
// « » » bascule à la main : ce choix tient tant que la situation ne change pas (mosaïque ouverte ou non), puis
// l'automatique reprend. Réduite, un clic sur la recherche ou un compteur — ou « / » — ramène la colonne PAR-DESSUS le
// détail, le temps d'y choisir : elle se replie dès qu'une session ou un écran s'ouvre, sur Échap, ou au clic à côté.
// railWanted et railCounts sont PURES (testées : server/test/rail-page.test.ts).
function railWanted(over, present) {
  return over && over.when === present ? !!over.rail : !!present;
}
function railCounts(items) {
  const n = { todo: 0, work: 0, idle: 0 };
  for (const it of items || []) { const s = it && it.state; if (s === 'waiting' || s === 'ask' || s === 'done') n.todo++; else if (s === 'busy' || s === 'shell') n.work++; else if (s === 'idle') n.idle++; }
  return n;
}
// Ordre des groupes de la liste. Mosaïque ouverte ailleurs : « À traiter » descend juste sous « Inactives » (à défaut,
// sous « Au travail ») ; les autres groupes gardent leur ordre. PURE (testée : server/test/rail-page.test.ts).
function listGroups(groups, mosaic) {
  const todo = mosaic ? groups.find(g => g.key === 'todo') : null;
  if (!todo) return groups;
  const rest = groups.filter(g => g !== todo);
  const after = Math.max(rest.findIndex(g => g.key === 'idle'), rest.findIndex(g => g.key === 'work'));
  return after < 0 ? groups : rest.slice(0, after + 1).concat(todo, rest.slice(after + 1));
}
let mosaicTodoOpen = false;   // « À traiter » déplié à la main pendant qu'une mosaïque est ouverte ailleurs
let railOver = null, railPeek = false, railSig = null;   // railOver : { rail, when } — le choix à la main et la situation où il a été fait
const mosaicElsewhere = () => { const now = Date.now(); for (const [w, at] of winMosaics) if (now - at >= 7000) winMosaics.delete(w); return winMosaics.size > 0; };
function setPeek(on) { railPeek = !!on && document.body.classList.contains('rail'); document.body.classList.toggle('peek', railPeek); }
function applyRail() {
  const present = mosaicElsewhere();
  if (railOver && railOver.when !== present) railOver = null;
  const rail = railWanted(railOver, present) && !mosaicMode;
  document.body.classList.toggle('rail', rail); if (!rail && railPeek) setPeek(false);
  const b = $('railbtn');
  b.textContent = rail ? '»' : '«';
  b.title = rail ? T('Garder la colonne des sessions dépliée', 'Keep the session column unfolded') : T('Réduire la colonne des sessions', 'Fold the session column') + (present ? '' : T(' (elle se réduit seule quand une mosaïque est ouverte dans une autre fenêtre)', ' (it folds by itself while a mosaic is open in another window)'));
  if (!rail || !data) return;
  const n = railCounts(allItems());
  for (const [k, fr, en] of [['todo', 'À traiter', 'To handle'], ['work', 'Au travail', 'Working'], ['idle', 'Inactives', 'Idle']]) {
    const p = $('rail' + k); p.classList.toggle('zero', !n[k]); p.querySelector('b').textContent = n[k] > 99 ? '99+' : String(n[k]);
    p.title = T(fr, en) + T(' : ', ': ') + n[k] + T(' — clic : afficher la liste', ' — click: show the list');
  }
}
{ const pin = rail => { railOver = { rail, when: mosaicElsewhere() }; applyRail(); };
  $('railbtn').onclick = () => pin(!document.body.classList.contains('rail'));
  $('railopen').onclick = () => pin(false);
  $('railopen').title = T('Déplier la colonne des sessions', 'Unfold the session column');
  $('railnew').title = T('Lancer une nouvelle session  ( + )', 'Start a new session  ( + )'); $('railnew').onclick = () => $('newbtn').click();
  $('railfind').title = T('Rechercher  ( / )', 'Search  ( / )'); $('railfind').onclick = () => { setPeek(true); $('q').focus(); $('q').select(); };
  for (const k of ['todo', 'work', 'idle']) $('rail' + k).onclick = () => setPeek(true);
  document.addEventListener('pointerdown', e => { if (railPeek && !e.composedPath().includes(document.querySelector('aside'))) setPeek(false); });
}
if (winChan) winChan.postMessage({ t:'hello' });   // une fenêtre qui s'ouvre demande aux autres ce qu'elles montrent et leurs brouillons
// La mosaïque dans sa propre fenêtre (à poser sur un autre écran) ; celle-ci revient à la page habituelle.
function mosaicPopup() {
  const w = window.open(location.pathname + '?view=mosaic', MOSAIC_WIN, 'popup,width=1280,height=900');
  if (!w) { say(T('fenêtre bloquée par le navigateur', 'window blocked by the browser')); mosaicNote(T('Fenêtre bloquée par le navigateur.', 'Window blocked by the browser.')); return; }
  if (mosaicMode) closeMosaic();
}
// ── Répondre à un dialogue DEPUIS LA TUILE (sessions bloquées sur une question seulement). Les options ne sont pas dans
// l'état : l'écran de chaque session bloquée est lu (/api/screen), l'un après l'autre, à chaque tour de 2 s — mesuré
// le 23/11/2026 sur un poste de 40 sessions : 8 ms la lecture en médiane, 41 ms au pire. Un dialogue simple (un choix,
// ou plusieurs questions à la suite) se répond d'un clic : chaque réponse fait passer à la question suivante, que la
// tuile relit et affiche. Choix multiple (cases à cocher), réponse libre, menu : dans le détail.
// GARDE : un clic RELIT l'écran avant d'envoyer ; si le dialogue n'est plus celui que la tuile affichait, rien ne
// part. Le serveur revérifie ensuite le libellé de l'option à l'écran (`expect`), comme pour le détail.
// mosaicDialog, mosaicSameDialog et mosaicOptionKeys sont PURES (testées par server/test/mosaic-page.test.ts).
// Écran d'une session → ce que la tuile en montre, ou null sans options numérotées (menu, dialogue coupé).
function mosaicDialog(text) {
  const d = parseDialog(String(text || ''));
  if (!d) return null;
  return { sig: JSON.stringify(d), q: d.q, preview: d.preview, at: d.opts.findIndex(o => o.sel), simple: !d.multi, tabs: d.tabs || '',
    opts: d.opts.map(o => ({ num: o.num, label: o.label, desc: o.desc.join(' '), sel: o.sel, expect: o.expect, free: /^(type something|other|autre)/i.test(o.label) })) };
}
// Le dialogue relu au moment du clic est-il celui que la tuile affichait ? (libellés, curseur, question : tout compte)
function mosaicSameDialog(shownSig, dlg) {
  return !!dlg && !!shownSig && dlg.sig === shownSig;
}
// Touches qui choisissent l'option num : son chiffre, ou — question avec aperçu, sourde aux chiffres — les flèches
// depuis le curseur puis Entrée. null : option inconnue.
function mosaicOptionKeys(dlg, num) {
  if (!dlg || !dlg.opts.some(o => o.num === num)) return null;
  if (!(dlg.preview && dlg.at >= 0)) return [{ t: String(num) }];
  const keys = Array.from({ length: Math.abs(num - 1 - dlg.at) }, () => ({ k: num - 1 > dlg.at ? 'Down' : 'Up' }));
  return keys.concat([{ k: 'Enter' }]);
}
const mosaicDlg = new Map();   // clé de session → { dlg, sent } : dialogue lu à l'écran ; sent : heure d'une réponse partie d'ici
let mosaicReading = false, mosaicSending = false;
async function mosaicScreen(it) {
  const r = await (await fetch(sx(it, '/api/screen?pid=' + it.pid), { cache:'no-store' })).json();
  return mosaicDialog(r.text);
}
async function mosaicScreens() {
  if (mosaicReading || mosaicSending || !mosaicMode || document.visibilityState === 'hidden' || link.down) return;
  mosaicReading = true; let changed = false;
  try {
    const waiting = allItems().filter(it => isLive(it) && it.state === 'waiting');
    for (const k of [...mosaicDlg.keys()]) if (!waiting.some(it => it.key === k)) { mosaicDlg.delete(k); changed = true; }
    for (const it of waiting) {                    // l'une après l'autre : le pilote ne lit qu'une console à la fois
      let dlg = null; try { dlg = await mosaicScreen(it); } catch { continue; }
      if (mosaicSending || !mosaicMode) return;
      const cur = mosaicDlg.get(it.key);
      // Réponse partie d'ici il y a moins de 3 s et écran pas encore changé : la tuile garde « réponse envoyée ».
      if (cur && cur.sent && Date.now() - cur.sent < 3000 && cur.dlg && dlg && cur.dlg.sig === dlg.sig) continue;
      if (!cur || cur.sent || (cur.dlg ? cur.dlg.sig : '') !== (dlg ? dlg.sig : '')) { mosaicDlg.set(it.key, { dlg, sent: 0 }); changed = true; }
    }
  } finally { mosaicReading = false; }
  if (changed && mosaicMode && data) renderMosaic();
}
async function mosaicAnswer(it, shownSig, keys, expect, what) {
  if (mosaicSending || !keys) return;
  mosaicSending = true; $('main').querySelectorAll('.mdlg button').forEach(b => { b.disabled = true; });
  try {
    const now = await mosaicScreen(it);
    if (!mosaicSameDialog(shownSig, now)) { mosaicDlg.set(it.key, { dlg: now, sent: 0 }); mosaicNote(T('Le dialogue a changé : rien n’a été envoyé — « ', 'The dialog changed: nothing was sent — "') + label(it) + T(' ».', '".')); return; }
    const r = await (await fetch(sx(it, '/api/keys?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ keys, expect }) })).json();
    if (r.error) mosaicNote(T('Non envoyé : ', 'Not sent: ') + r.error);
    else { mosaicDlg.set(it.key, { dlg: now, sent: Date.now() }); mosaicNote(what + T(' — « ', ' — "') + label(it) + T(' »', '"')); }
  } catch { mosaicNote(T('Échec de la demande.', 'Request failed.')); }
  // Les boutons de TOUTES les tuiles ont été désactivés le temps de l'envoi : leurs tuiles sont refaites.
  finally { mosaicSending = false; for (const k of mosaicDlg.keys()) mosaicNodes.delete(k); if (mosaicMode && data) renderMosaic(); setTimeout(() => { if (!ticking) tick(); }, 400); }
}
function mosaicDialogBox(it, entry) {
  const dlg = entry && entry.dlg;
  if (entry && entry.sent) return el('div', 'mnote ok', T('Réponse envoyée au terminal…', 'Answer sent to the terminal…'));
  if (!dlg) return el('div', 'mnote', entry ? T('Un menu ou un dialogue sans options est ouvert dans le terminal — clic pour le piloter dans le détail.', 'A menu or a dialog without options is open in the terminal — click to drive it in the detail.') : T('Un dialogue est ouvert dans le terminal — lecture…', 'A dialog is open in the terminal — reading…'));
  const box = el('div', 'dlg mdlg'), can = canWrite && dlg.simple;
  if (dlg.tabs) box.append(el('div', 'tabs', dlg.tabs));   // plusieurs questions : où on en est
  if (dlg.q) box.append(el('div', 'q', dlg.q));
  const os = el('div', 'opts');
  for (const o of dlg.opts) {
    const b = el('button', 'opt' + (o.sel ? ' sel' : '')); b.append(el('span', 'n', o.num + '.'), el('span', null, o.label));
    if (o.desc) b.append(el('span', 'd', o.desc));
    { const w = browserOptionNote(o.label + ' ' + (o.desc || ''), browserPairs()); if (w) b.append(el('span', 'd', w)); }
    if (!can) { b.classList.add('off'); b.title = T('Clic : y répondre dans le détail de la session', 'Click: answer it in the detail of the session'); }   // grisée, pas désactivée : le clic ouvre le détail
    else if (o.free) { b.title = T('Réponse libre : s’écrit dans le détail de la session', 'Free answer: written in the detail of the session'); b.onclick = () => mosaicSend({ sel: it.key }); }
    else { b.title = T('Répondre « ' + o.num + ' » dans le terminal — l’écran est relu juste avant', 'Answer "' + o.num + '" in the terminal — the screen is read again just before'); b.onclick = () => mosaicAnswer(it, dlg.sig, mosaicOptionKeys(dlg, o.num), o.expect, T('Option ' + o.num + ' envoyée', 'Option ' + o.num + ' sent')); }
    os.append(b);
  }
  box.append(os);
  if (can) { const row = el('div', 'row keys'), b = el('button', null, T('Échap', 'Esc')); b.title = T('Annuler le dialogue dans le terminal', 'Cancel the dialog in the terminal'); b.onclick = () => mosaicAnswer(it, dlg.sig, [{ k: 'Esc' }], null, T('Échap envoyé', 'Esc sent')); row.append(b); box.append(row); }
  else box.append(el('div', 'hint', canWrite ? T('Choix multiple (cases à cocher) : clic pour y répondre dans le détail.', 'Multiple choice (checkboxes): click to answer it in the detail.') : T('Lecture seule : réponds depuis le poste.', 'Read-only: answer from the machine.')));
  return box;
}
// ── Répondre DEPUIS LA TUILE : « Répondre » déplie une zone de texte (Entrée envoie, Maj+Entrée va à la ligne, Échap
// referme), et la proposition de prompt se lance d'un clic. Même route que le détail (/api/send) : ses gardes sont
// celles du serveur. Une commande « / » part d'ici aussi (une proposition « /ship » complétée après « Modifier », par
// exemple), avec les gardes du détail : confirmation de ce qui ne se rattrape pas, « Envoyer quand même » pour une
// commande inconnue. Seule celle qui ouvre un menu dans le terminal reste au détail, où il se pilote au pavé de touches.
// Le BROUILLON est celui du détail (même clé de stockage) et SUIT ENTRE FENÊTRES par le canal : tapé dans la mosaïque,
// il est dans le détail ouvert sur l'autre écran, et l'inverse ; une fenêtre qui s'ouvre reçoit ceux des autres.
// mosaicCanReply et mosaicReplyText sont PURES (testées par server/test/mosaic-page.test.ts).
// Une réponse libre a un sens quand la session attend à son invite : tour fini (à relire, attend ta décision). Pas sur un
// dialogue ouvert (il se répond par ses options), ni sans droit d'écriture (`write`).
function mosaicCanReply(it, write) {
  return !!write && !!it && (it.kind === 'open' || it.kind === 'peer') && !it.headless && (it.status === 'idle' || it.status === 'shell');
}
// Texte de la zone → ce qui part : { text } ; ou { refuse: 'empty' } ; ou { refuse: 'menu', name } pour une commande
// qui ouvre un menu dans le terminal (toujours, ou nue sans argument) ; ou { refuse: 'nolist' } pour une commande
// quand la liste de la session est vide (illisible : on ne saurait pas si elle ouvre un menu, que la tuile ne pilote
// pas). `commands` : celles de la session (/api/commands). Une commande absente d'une liste lue part : le serveur la
// refuse (unknownCommand) et la page propose de forcer.
function mosaicReplyText(value, commands) {
  const text = String(value || '').trim();
  if (!text) return { refuse: 'empty' };
  const m = /^(\/[A-Za-z][\w.:-]*)(?=\s|$)/.exec(text);
  if (m && !(commands && commands.length)) return { refuse: 'nolist' };
  const c = m && commands.find(x => x && x.name === m[1].toLowerCase());
  if (c && (c.dialog === 'always' || (c.dialog === 'bare' && !/\S/.test(text.slice(m[1].length))))) return { refuse: 'menu', name: c.name };
  return { text };
}
const mosaicReplying = new Set();   // clés des sessions dont la zone de réponse est dépliée
let mosaicReplyBusy = false;
const mosaicArea = key => [...$('main').querySelectorAll('.mrtext')].find(t => t.dataset.key === key) || null;
// Dire un brouillon aux autres fenêtres ; en entendre un : le garder, et le montrer là où cette session a une zone
// de réponse ouverte — sauf dans le champ où l'on est en train de taper.
function draftTell(key, text) { if (winChan) winChan.postMessage({ t:'draft', key, text: String(text || '') }); }
function draftHeard(key, text) {
  draftSave(sessionStorage, key, text);
  for (const t of [$('sendtext'), mosaicMode ? mosaicArea(key) : null]) if (t && t.dataset.key === key && t !== document.activeElement && t.value !== text) { t.value = text; growArea(t); }
}
// Occupé DÈS l'entrée : la liste des commandes et les confirmations s'attendent, et un second Entrée (ou un clic sur
// « Envoyer ») pendant ce temps enverrait le texte deux fois.
async function mosaicReply(it) {
  const ta = mosaicArea(it.key); if (!ta || mosaicReplyBusy) return;
  mosaicReplyBusy = true; ta.disabled = true;
  let sent = false, done = false;
  try {
    const slash = /^\s*\//.test(ta.value), ck = cmdKey(it);
    if (slash) await loadCommands(ck);
    const r = mosaicReplyText(ta.value, knownCommands(ck));
    if (r.refuse === 'empty') return;
    if (r.refuse === 'menu') { mosaicNote(T(r.name + ' ouvre un menu dans le terminal : lance-la depuis le détail de la session, où il se pilote au pavé de touches.', r.name + ' opens a menu in the terminal: launch it from the detail of the session, where you drive it with the key pad.')); return; }
    if (r.refuse === 'nolist') { mosaicNote(T('Liste des commandes de cette session illisible : lance la commande depuis le détail de la session.', 'This session’s command list could not be read: launch the command from the detail of the session.')); return; }
    if (link.down) { mosaicNote(T('Serveur injoignable — le message reste dans la zone.', 'Server unreachable — the message stays in the box.')); return; }
    if (slash && !await slashConfirm(r.text, ck, '« ' + label(it) + ' »')) return;
    done = true;
    const post = force => fetch(sx(it, '/api/send?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(force ? { text: r.text, force: true } : { text: r.text }) }).then(x => x.json());
    let a = await post(false);
    if (a.unknownCommand && await unknownAsk(a.unknownCommand)) a = await post(true);
    if (a.error) mosaicNote(T('Non envoyé : ', 'Not sent: ') + a.error);
    else { sent = true; draftSave(sessionStorage, it.key, ''); draftTell(it.key, ''); mosaicReplying.delete(it.key); mosaicNodes.delete(it.key); mosaicNote(T('Envoyé à « ', 'Sent to "') + label(it) + T(' ».', '".')); }
  } catch { mosaicNote(T('Échec de la demande.', 'Request failed.')); }
  finally {
    mosaicReplyBusy = false; if (!sent) ta.disabled = false;
    if (done) { if (mosaicMode && data) renderMosaic(); tick(); } else if (document.contains(ta)) ta.focus();
  }
}
function mosaicReplyBox(it) {
  const box = el('div', 'mreply'), ta = promptArea('', 2), row = el('div', 'row');
  ta.removeAttribute('id'); ta.classList.add('mrtext'); ta.dataset.key = it.key; ta.maxLength = 20000; ta.value = draftLoad(sessionStorage, it.key);
  ta.placeholder = T('Ta réponse… — Entrée pour envoyer · Maj+Entrée : à la ligne · Échap : refermer', 'Your reply… — Enter to send · Shift+Enter: new line · Esc: close');
  ta.addEventListener('input', () => { draftSave(sessionStorage, it.key, ta.value); draftTell(it.key, ta.value); });
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopPropagation(); mosaicReply(it); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); mosaicReplying.delete(it.key); mosaicNodes.delete(it.key); renderMosaic(); }
  });
  const go = el('button', 'primary', T('Envoyer', 'Send')); go.onclick = e => { e.stopPropagation(); mosaicReply(it); };
  row.append(go); box.append(ta, row);
  requestAnimationFrame(() => growArea(ta));
  return box;
}
function mosaicSuggestBox(it, sug) {
  const box = el('div', 'msug'), go = el('button', 'primary', sug.guessed ? T('▶ Envoyer', '▶ Send') : T('▶ Lancer', '▶ Launch'));
  const lab = el('span', 'slabel', sug.guessed ? T('💭 Réponse probable', '💭 Likely reply') : T('💡 Proposition de Claude Code', '💡 Claude Code suggestion')); if (sug.guessed) lab.title = GUESS_TIP();
  go.title = sug.guessed ? T('Tape cette réponse dans la session et l’envoie', 'Types this reply into the session and sends it') : T('Lance cette proposition dans la session ; le serveur revérifie qu’elle est encore à l’écran', 'Launches this suggestion in the session; the server checks again that it is still on screen');
  go.onclick = async e => { e.stopPropagation(); go.disabled = true; await launchSuggestion(it, sug.text, sug.guessed); if (notice) mosaicNote(notice); };
  const ed = el('button', null, T('✎ Modifier', '✎ Edit')); ed.title = T('Recopie la proposition dans la zone de réponse', 'Copies the suggestion into the reply box');
  ed.onclick = e => {
    e.stopPropagation(); const text = sug.text.endsWith('…') ? sug.text.slice(0, -1).trimEnd() : sug.text;
    draftSave(sessionStorage, it.key, text); draftTell(it.key, text); mosaicReplying.add(it.key); mosaicNodes.delete(it.key); renderMosaic(); const ta = mosaicArea(it.key); if (ta) ta.focus();
  };
  const tx = el('span', 'stext', sug.text), ref = stepRef(it, sug.text); if (ref) tx.append(' ', ref);
  box.append(lab, tx, go, ed);
  return box;
}
// Tuile de REPLI pour un élément dont la tuile n'a pas pu être construite : elle dit qu'il attend, reste cliquable, et
// l'erreur va dans la console (une fois par élément et par message). mosaicBrokenInfo est PURE (testée par
// server/test/mosaic-page.test.ts) et ne doit jamais lever, quoi qu'on lui passe.
function mosaicBrokenInfo(t, err) {
  const o = t && typeof t === 'object' ? t : {}, it = o.it && typeof o.it === 'object' ? o.it : {}, row = o.row && typeof o.row === 'object' ? o.row : {};
  const title = [it.title, it.name, row.label, it.sessionId, o.key].find(v => typeof v === 'string' && v.trim()) || '?';
  const kind = ['session', 'run', 'chat'].includes(o.kind) ? o.kind : 'session';
  const state = ['waiting', 'ask', 'done'].includes(o.state) ? o.state : 'ask';
  let why = ''; try { why = String(err && err.message ? err.message : err).slice(0, 200); } catch { why = '?'; }
  return { key: typeof o.key === 'string' ? o.key : '', kind, state, title: title.slice(0, 200), why };
}
const mosaicBad = new Map();   // clé → { why, node } : tuiles de repli, gardées tant que la même erreur dure
function mosaicBroken(t, err) {
  const b = mosaicBrokenInfo(t, err), had = mosaicBad.get(b.key);
  const when = n => { try { n.querySelector('.mwhen').textContent = T('depuis ' + ago(data.now - t.since), 'for ' + ago(data.now - t.since)); } catch { /* date illisible : sans durée */ } return n; };
  if (had && had.why === b.why) return when(had.node);
  console.error('[sessions] mosaïque : tuile non construite —', b.key, b.kind, err);
  const node = el('div', 'mtile broken ' + b.state + ' k-' + b.kind), head = el('div', 'mth'), title = el('div', 'mtt'), sub = el('div', 'mts');
  title.append(el('span', 'dot'), ' ' + b.title); sub.append(T('attend ton attention · ', 'waiting for you · '), el('span', 'mwhen'));
  head.append(title, sub);
  node.append(head, el('div', 'mnote', T('Cette tuile n’a pas pu être affichée (erreur notée dans la console du navigateur) — clic pour ouvrir.', 'This tile could not be displayed (error logged in the browser console) — click to open.')));
  node.title = b.why;
  node.onclick = () => { if (b.key) mosaicSend(b.kind === 'chat' ? { view:'chats' } : { sel: b.key }); };
  mosaicBad.set(b.key, { why: b.why, node });
  return when(node);
}
// Tout ce dont dépend le rendu d'une tuile du lanceur : la tuile n'est refaite que s'il change.
function mosaicRunSig(it) {
  const r = it.run, vw = viewOf(it), wait = requestWait(it), h = hdInfo[r.hd];
  return [runSub(it), JSON.stringify(it.cards || []), vw.stage, vw.band && vw.band.kind, (vw.fixKinds || []).join(','), wait && wait.detail, wait && wait.stage, r.detail, it.pr,
    closedOf(it), JSON.stringify((h && h.value) || null)].join('|');
}
function renderMosaic(force) {
  const main = $('main');
  void mosaicChats(); void mosaicScreens();
  const chats = chatsOff() ? [] : chatsData && chatsData.rows;
  const every = mosaicTiles(mosaicUnseen(allItems(), runSeenRead()), chats, data.now), busy = allItems().filter(it => it.state === 'busy' || it.state === 'shell').length;
  const offered = mosaicKinds(), kinds = mosaicView.kinds.filter(k => offered.includes(k)), tiles = mosaicArrange(every, kinds, mosaicView.sort);
  mosaicRunReads(tiles);
  const fresh = detailKey !== '__mosaic__';
  if (force || fresh) {
    detailKey = '__mosaic__'; mosaicNodes.clear(); main.replaceChildren();
    const h = el('div', 'dtitle', T('Mosaïque — ce qui t’attend', 'Mosaic — what is waiting for you'));
    if (window.name !== MOSAIC_WIN) { const b = el('button', 'mpop', T('↗ Dans une fenêtre', '↗ In a window')); b.title = T('Ouvrir la mosaïque dans sa propre fenêtre, à poser sur un autre écran ; cette fenêtre revient à la page habituelle  ( Maj+clic sur ⊞ )', 'Open the mosaic in its own window, to put on another screen; this window goes back to the usual page  ( Shift+click on ⊞ )'); b.onclick = mosaicPopup; h.append(' ', b); }
    main.append(h, el('div', 'meta mmeta'), el('div', 'mnotice'), el('div', 'mgrid'));
  }
  const n = k => every.filter(t => t.kind === k).length;
  // [début, fin] : la fin (.wl) est masquée sur écran étroit, où la barre tient sur une ligne.
  const names = { session: [plural(n('session'), 'session', 'sessions'), ''], run: [T(plural(n('run'), 'demande', 'demandes'), plural(n('run'), 'request', 'requests')), T(' du lanceur', ' (launcher)')], chat: [plural(n('chat'), 'conversation', 'conversations'), ''] };
  const bar = mosaicBar(force || fresh);
  for (const b of bar.querySelectorAll('.mfk')) {
    const k = b.dataset.kind, on = kinds.includes(k);
    b.hidden = !offered.includes(k); b.replaceChildren(names[k][0]); if (names[k][1]) b.append(el('span', 'wl', names[k][1])); b.classList.toggle('on', on); b.classList.toggle('zero', !n(k)); b.setAttribute('aria-pressed', String(on));
    b.title = on ? T('Retirer du filtre', 'Take out of the filter') : T('N’afficher que cette sorte (d’autres peuvent s’y ajouter)', 'Show this kind only (others can be added)');
  }
  bar.querySelector('.mfbusy').textContent = T(busy + ' au travail', busy + ' working');
  { const sel = bar.querySelector('.mfsort'); if (sel.value !== mosaicView.sort) sel.value = mosaicView.sort; bar.querySelector('.mfsortw').classList.toggle('on', mosaicView.sort !== 'kind'); }
  main.querySelector('.mmeta').textContent = (kinds.length ? T(tiles.length + ' sur ' + every.length + ' affichées. ', tiles.length + ' of ' + every.length + ' shown. ') : '') + T('Clic sur une tuile : ouvrir. Rien n’est marqué lu sans « Vu », « Écarter » ou ouverture.', 'Click a tile: open it. Nothing is marked read without "Seen", "Dismiss" or opening.');
  const box = main.querySelector('.mgrid'), next = [], openKeys = winOpenKeys([...winOpen.values()], Date.now());
  const act = document.activeElement, typing = act && act.classList && act.classList.contains('mrtext') ? { key: act.dataset.key, a: act.selectionStart, b: act.selectionEnd } : null;
  for (const t of tiles) {
   // UNE TUILE QUI ÉCHOUE NE FIGE PAS LES AUTRES : sans cette garde, une erreur sur une seule tuile arrêtait le rendu
   // entier, et la mosaïque restait sur son dernier état — les sessions arrivées ensuite n'y apparaissaient plus.
   try {
    let fu = t.kind === 'run' ? null : mosaicFull.get(t.key);
    if (fu && fu.of !== t.text) { void mosaicReadFull(t); fu = mosaicFull.get(t.key); }   // nouvelle réponse : la tuile reste dépliée, le message est relu
    const dl = mosaicDlg.get(t.key), rp = t.kind === 'session' ? (mosaicReplying.has(t.key) ? 'R' : '') + '|' + (t.it.suggestion || '') + '|' + ((t.it.askVerdict && t.it.askVerdict.reply) || '') + '|' + t.it.status + '|' + (fu ? 'F' + (fu.busy ? 'b' : '') + (fu.err ? 'e' : '') + (fu.text || '').length : '') : fu ? 'F' : '';
    const sig = [t.kind, t.state, t.pill, t.text, rp, dl ? (dl.sent ? 'sent' : '') + (dl.dlg ? dl.dlg.sig : '-') : '', t.it ? label(t.it) + '|' + (t.it.waitingFor || '') + '|' + !!t.it.done + '|' + !!t.it.fav + '|' + (t.kind === 'run' ? mosaicRunSig(t.it) : '') : t.row.label + '|' + t.row.lastFrom, canWrite].join('\n');
    let c = mosaicNodes.get(t.key);
    if (!c || c.sig !== sig) { c = { sig, node: mosaicTile(t) }; mosaicNodes.set(t.key, c); }
    c.node.querySelector('.mwhen').textContent = T('depuis ' + ago(data.now - t.since), 'for ' + ago(data.now - t.since));
    c.node.classList.toggle('open', t.kind !== 'chat' && openKeys.has(t.key));
    next.push(c.node); mosaicBad.delete(t.key);
   } catch (e) { mosaicNodes.delete(t.key); next.push(mosaicBroken(t, e)); }   // refaite au tour suivant : l'erreur peut tenir à un état passager
  }
  // Ménage sur TOUTES les tuiles, pas sur celles du filtre : une tuile filtrée garde son message déplié et sa réponse en cours.
  for (const k of [...mosaicNodes.keys()]) if (!every.some(t => t.key === k)) mosaicNodes.delete(k);
  for (const k of [...mosaicBad.keys()]) if (!every.some(t => t.key === k)) mosaicBad.delete(k);
  for (const k of [...mosaicFull.keys()]) if (!every.some(t => t.key === k)) mosaicFull.delete(k);
  if (!next.length) next.push(el('div', 'mempty', every.length ? T('Rien dans ce filtre.', 'Nothing in this filter.') : T('Rien ne t’attend.', 'Nothing is waiting for you.')));
  placeTiles(box, next);
  if (typing) { const ta = mosaicArea(typing.key); if (ta && ta !== document.activeElement) { ta.focus(); try { ta.setSelectionRange(typing.a, typing.b); } catch {} } }
  for (const k of [...mosaicReplying]) if (!every.some(t => t.key === k)) mosaicReplying.delete(k);   // session repartie : sa zone se referme
}
// Mettre les tuiles de `next` dans `box`, dans cet ordre, SANS retirer du document celles qui y sont déjà à leur place :
// retirer puis remettre un nœud remet son défilement à zéro (la tuile reviendrait au début de sa réponse) et perd une
// sélection en cours. Seules sortent les tuiles disparues ; seules entrent les nouvelles, devant la tuile qui les suit.
// PURE au sens des tests (server/test/mosaic-page.test.ts) : ne touche qu'à box.children / removeChild / insertBefore.
function placeTiles(box, next) {
  const keep = new Set(next);
  for (const c of [...box.children]) if (!keep.has(c)) box.removeChild(c);
  for (let i = 0; i < next.length; i++) if (box.children[i] !== next[i]) box.insertBefore(next[i], box.children[i] || null);
}

// ── Conversations Teams (💬, module « teams », teams-watcher.ts) : la vue TRANSVERSE, une ligne par chat et non par
// session. Le veilleur liste tous les chats actifs (qu'une session y soit abonnée ou non) ; la page les range en « à toi
// de répondre » (dernier mot au collègue, aucune session ne l'a reçu), « à voir » (il s'y est passé quelque chose depuis
// ton dernier pointage : un collègue a écrit, ou une session a écrit en ton nom) et « à jour ». L'état lu de Teams ne
// sert pas : le veilleur marque lu ce qu'une session a traité. Lue par /api/teams-conversations, relue toutes les 30 s
// et dès que le veilleur a refait sa liste ; les compteurs du bouton viennent de l'état (data.teams.conversations).
let chatsMode = false, chatsData = null, chatsTimer = null;
/** Texte d'une pastille de la barre d'outils : rien à zéro, « 99+ » au-delà (la pastille reste de la taille du coin). */
function badgeText(n) {
  return n > 99 ? '99+' : n > 0 ? String(n) : '';
}
const chatsOff = () => !(data && data.teams && data.teams.conversations);
function chatsBadge() {
  const c = data && data.teams && data.teams.conversations, b = $('chatsbtn'); b.hidden = !c; if (!c) return;
  const n = c.reply + c.unseen; $('chatsn').textContent = badgeText(n);
  if (chatsMode && chatsData && chatsData.at !== c.at) loadChats();   // le veilleur vient de refaire sa liste
}
function openChats() { if (chatsOff()) return; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; selected = null; sessionStorage.removeItem('cc.sel'); chatsMode = true; setPane(true);
  clearInterval(chatsTimer); chatsTimer = setInterval(loadChats, 30000); renderList(); renderDetail(true); loadChats(); }
function closeChats() { chatsMode = false; setPane(false); clearInterval(chatsTimer); renderDetail(true); }
async function loadChats(force) {
  if (!chatsMode) { clearInterval(chatsTimer); return; }
  // Pendant qu'on tape une réponse, la liste n'est pas redessinée sous les doigts (elle l'est à l'envoi, ou à la relecture suivante).
  try { const r = await fetch('/api/teams-conversations', { cache:'no-store' }); chatsData = r.ok ? await r.json() : null; if (chatsMode && (force === true || !chatBusy())) renderChats(); } catch { say(T('conversations illisibles', 'could not read the conversations')); }
}
// chatGroups est PURE (testée par server/test/conversations-page.test.ts) : lignes du serveur → les trois groupes de la vue.
function chatGroups(rows) {
  const g = [
    { key:'reply', title:T('À toi de répondre', 'Your turn to reply'), hint:T('le dernier mot est au collègue et aucune session ne l’a reçu', 'a colleague wrote last and no session received it'), rows:[] },
    { key:'unseen', title:T('À voir', 'To look at'), hint:T('du nouveau depuis ton dernier pointage : un collègue a écrit, ou une session a écrit en ton nom', 'something new since you last checked: a colleague wrote, or a session wrote on your behalf'), rows:[] },
    { key:'ok', title:T('À jour', 'Up to date'), hint:'', rows:[] },
  ];
  for (const r of rows || []) (r.ball === 'reply' ? g[0] : r.unseen ? g[1] : g[2]).rows.push(r);
  for (const x of g) x.rows.sort((a, b) => b.lastAt - a.lastAt);
  return g;
}
async function chatSeen(chatId, action, at) {
  if (!canWrite) return;
  try {
    const r = await (await fetch('/api/teams-seen', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ chatId, action, at }) })).json();
    if (r.error) say(T('refusé : ', 'refused: ') + r.error);
  } catch { say(T('échec de la demande', 'request failed')); }
  loadChats(true);
}
const CHAT_ICON = { oneOnOne:'👤', group:'👥', meeting:'📅' };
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
  try { const r = await (await fetch('/api/folders', { cache:'no-store' })).json(); chatFolders = r.folders || []; } catch { return; }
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
const chatBusy = () => chatTyping() || !!chatPicking;
// chatTargets est PURE (testée par server/test/conversations-page.test.ts) : les sessions à qui confier un fil — ouvertes,
// avec terminal, la plus récemment active d'abord.
function chatTargets(items) {
  return (items || []).filter(i => i.kind === 'open' && !i.headless && i.sessionId).sort((a, b) => (b.since || 0) - (a.since || 0));
}
async function chatLink(chatId, action, sessionId) {
  if (!canWrite) return;
  const fresh = action === 'attach' && sessionId === 'new';
  const extra = action === 'attach' ? { anchors: [...chatPickAnchors.keys()], note: chatPickNote, once: !chatPickFollow, ...(fresh ? { cwd: chatPickCwd, model: chatPickModel } : {}) } : {};
  if (fresh) { localStorage.setItem('cc.chatcwd', chatPickCwd); localStorage.setItem('cc.chatmodel', chatPickModel); }
  try {
    const r = await (await fetch('/api/teams-link', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ chatId, action, sessionId, ...extra }) })).json();
    if (r.error) say(T('refusé : ', 'refused: ') + r.error); else say(action === 'detach' ? T('fil détaché', 'thread detached') : sessionId === 'new' ? T('fil confié : une nouvelle session s’ouvre', 'thread handed over: a new session is opening') : T('fil confié : la session le reçoit dans un instant', 'thread handed over: the session gets it in a moment'));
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
  try { const r = await fetch('/api/teams-thread?chatId=' + encodeURIComponent(chatId), { cache:'no-store' }); if (chatThreads.has(chatId)) chatThreads.set(chatId, r.ok ? await r.json() : { fresh:false, messages:[] }); }
  catch { chatThreads.delete(chatId); say(T('fil illisible', 'could not read the thread')); }
  if (chatsMode) renderChats();
}
async function chatSend(chatId) {
  const text = (chatDrafts.get(chatId) || '').trim(); if (!text || chatSending || !canWrite) return;
  chatSending = chatId; renderChats();
  try {
    const r = await (await fetch('/api/teams-reply', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ chatId, text }) })).json();
    if (r.error) say(T('non envoyé : ', 'not sent: ') + r.error); else { chatDrafts.delete(chatId); chatReplying.delete(chatId); chatThreads.delete(chatId); say(T('envoyé dans Teams', 'sent in Teams')); }
  } catch { say(T('échec de la demande — vérifie dans Teams avant de renvoyer', 'request failed — check in Teams before sending again')); }
  chatSending = null; await loadChats(true);
}
function renderChats() {
  const main = $('main'), keep = detailKey === '__chats__' ? main.scrollTop : 0;
  const foc = chatTyping() ? document.activeElement : null, focId = foc && foc.closest('.creply').dataset.chat, sel = foc && [foc.selectionStart, foc.selectionEnd];
  detailKey = '__chats__'; main.replaceChildren();
  const D = chatsData, rows = D && D.rows;
  main.append(el('div', 'dtitle', T('Conversations Teams', 'Teams conversations')));
  if (!D) { main.append(el('div', 'meta', T('Chargement…', 'Loading…'))); return; }
  if (!rows) { main.append(el('div', 'meta', T('Vue éteinte : le veilleur n’a encore rien listé ({ "conversations": { "enabled": true } } dans modules.teams de config.json).', 'View off: the watcher has not listed anything yet ({ "conversations": { "enabled": true } } in modules.teams of config.json).'))); return; }
  const groups = chatGroups(rows), todo = groups[0].rows.length + groups[1].rows.length;
  const canSend = canWrite && !!(data.teams && data.teams.conversations && data.teams.conversations.send);
  const meta = el('div', 'meta', T(rows.length + ' chats actifs sur 14 jours (1:1, groupes, réunions), qu’une session les suive ou non · liste d’il y a ' + ago(data.now - D.at) + ' · '
    + (todo ? todo + ' à traiter' : 'tu es à jour partout') + '. « Vu » pointe le dernier message affiché : ce qui arrive ensuite revient « à voir ».', rows.length + ' active chats over 14 days (1:1, groups, meetings), whether a session follows them or not · list from ' + ago(data.now - D.at) + ' ago · '
    + (todo ? todo + ' to handle' : 'you are up to date everywhere') + '. "Seen" marks the last message shown: anything that arrives after comes back "to look at".'));
  main.append(meta);
  const box = el('div', 'chats');
  for (const g of groups) {
    if (!g.rows.length && g.key !== 'reply') continue;
    const h = el('div', 'chead', g.title + ' · ' + g.rows.length); if (g.hint) h.append(el('span', 'tx', g.hint));
    if (g.key === 'unseen' && g.rows.length > 1 && canWrite) { const b = el('button', null, T('Tout marquer vu', 'Mark all seen')); b.title = T('Pointe toutes les conversations « à voir » d’un coup (celles où c’est à toi de répondre restent)', 'Marks all "to look at" conversations at once (the ones waiting for your reply stay)'); b.onclick = () => chatSeen('*', 'seen', D.at); h.append(b); }
    box.append(h);
    if (!g.rows.length) box.append(el('div', 'meta', T('Personne n’attend ta réponse.', 'Nobody is waiting for your reply.')));
    for (const r of g.rows) {
      const row = el('div', 'crow g-' + g.key + (chatPicking === r.chatId ? ' picking' : ''));
      const t = el('div', 'ct', (CHAT_ICON[r.type] || '') + ' ' + (r.label || T('(chat sans nom)', '(unnamed chat)'))); t.append(el('span', 'when', T('il y a ' + ago(data.now - r.lastAt), ago(data.now - r.lastAt) + ' ago'))); row.append(t);
      const bs = el('div', 'cb');
      if (r.webUrl) { const l = el('a', null, 'Teams ↗'); l.href = r.webUrl; l.target = '_blank'; l.rel = 'noopener'; l.title = T('Ouvrir la conversation dans Teams', 'Open the conversation in Teams'); bs.append(l); }
      { const b = el('button', null, chatThreads.has(r.chatId) ? T('Replier', 'Collapse') : T('Fil', 'Thread')); b.title = T('Les derniers messages de la conversation, en entier', 'The latest messages of the conversation, in full'); b.onclick = () => chatToggleThread(r.chatId); bs.append(b); }
      if (canSend) { const b = el('button', null, T('Répondre', 'Reply')); b.title = T('Écrire ta réponse ici : elle part dans Teams en ton nom, sans ouvrir Teams', 'Write your reply here: it goes to Teams on your behalf, without opening Teams'); b.onclick = () => { chatReplying.has(r.chatId) ? chatReplying.delete(r.chatId) : chatReplying.add(r.chatId); renderChats(); const ta = main.querySelector('.creply[data-chat="' + CSS.escape(r.chatId) + '"] textarea'); if (ta) ta.focus(); }; bs.append(b); }
      if (canWrite && r.link) { const b = el('button', null, T('Détacher', 'Detach')); b.title = T('La session ne recevra plus les messages de ce fil', 'The session will no longer receive the messages of this thread'); b.onclick = () => chatLink(r.chatId, 'detach'); bs.append(b); }
      else if (canWrite) { const b = el('button', null, T('Confier', 'Hand over')); b.title = T('Confier ce fil à une session : elle reçoit les messages à traiter puis toute la suite, jusqu’au détachement. Elle propose, rien ne part sans toi.', 'Hand this thread over to a session: it receives the messages to handle and everything after, until you detach it. It suggests, nothing is sent without you.'); b.onclick = () => chatPick(r.chatId, null); bs.append(b); }
      if (g.key === 'reply') { const b = el('button', null, T('Rien à répondre', 'Nothing to reply')); b.title = T('Tu as lu, il n’y a rien à répondre : la conversation passe « à jour » jusqu’au prochain message', 'You read it, there is nothing to reply: the conversation is "up to date" until the next message'); b.onclick = () => chatSeen(r.chatId, 'seen', r.lastAt); bs.append(b); }
      else if (g.key === 'unseen') { const b = el('button', null, T('Vu', 'Seen')); b.title = T('Tu as vu ce qui s’est passé ici : la conversation passe « à jour » jusqu’au prochain message', 'You saw what happened here: the conversation is "up to date" until the next message'); b.onclick = () => chatSeen(r.chatId, 'seen', r.lastAt); bs.append(b); }
      else if (r.by !== 'me' && r.by !== 'app') { const b = el('button', null, '↺'); b.title = T('Remettre à voir', 'Mark as to look at again'); b.onclick = () => chatSeen(r.chatId, 'unseen', r.lastAt); bs.append(b); }
      row.append(bs);
      const th = chatThreads.get(r.chatId);
      if (chatThreads.has(r.chatId)) {
        // Fil déplié : les derniers messages, du plus ancien au plus récent (il remplace les messages à lire, qu'il contient).
        const x = el('div', 'cthread');
        if (!th) x.append(el('div', 'tx', T('chargement…', 'loading…')));
        else { if (!th.messages.length || !th.fresh) x.append(el('div', 'tx', th.messages.length ? T('fil pas encore relu depuis le dernier message (prochaine passe du veilleur, 2 min)', 'thread not re-read since the last message yet (next watcher pass, 2 min)') : T('fil pas encore lu par le veilleur (prochaine passe, 2 min)', 'thread not read by the watcher yet (next pass, 2 min)'))); for (const m of th.messages) x.append(chatMsg(m, true, r.chatId, !!r.link)); }
        row.append(x); if (th) requestAnimationFrame(() => { x.scrollTop = x.scrollHeight; });
      } else {
        const m = el('div', 'cm'), news = r.news || [];
        if (news.length > 1) m.append(el('div', 'cnt', T(news.length + ' messages à lire', news.length + ' messages to read')));
        if (news.length) for (const x of news) m.append(chatMsg(x, news.length > 1, r.chatId, !!r.link));
        else {
          const last = chatMsg({ by: r.by, from: r.lastFrom, at: r.lastAt, text: r.excerpt }, false);
          // « À jour » : deux lignes suffisent, un clic donne le message entier.
          if (g.key === 'ok' && !chatWide.has(r.chatId)) { last.classList.add('clamp'); last.title = T('Clic : afficher le message en entier', 'Click: show the whole message'); last.onclick = () => { chatWide.add(r.chatId); renderChats(); }; }
          m.append(last);
        }
        row.append(m);
      }
      const s = el('div', 'cs');
      if (r.ball === 'reply') s.append(el('span', 'tag toreply', T('à toi de répondre', 'your turn to reply') + (r.why ? ' — ' + CHAT_WHY[r.why] : '')));
      else if (r.ball === 'session') s.append(el('span', 'tag ses', r.link ? (r.link.pending ? T('confié — remise à la session en cours', 'handed over — delivery to the session in progress') : T('confié — la session a reçu ce message', 'handed over — the session received this message')) : T('une session a reçu ce message', 'a session received this message')));
      if (r.link && r.ball !== 'session') s.append(el('span', 'tag link', T('🔗 fil confié', '🔗 thread handed over')));
      if (r.link && r.link.lastError) s.append(el('span', 'lerr', T('remise en attente : ', 'delivery pending: ') + r.link.lastError));
      else if (r.ball === 'waiting') s.append(el('span', 'tag wait', T('en attente de leur réponse', 'waiting for their reply')));
      for (const x of r.sessions) {
        const it = allItems().find(i => i.sessionId === x.sessionId && i.kind !== 'run' && i.kind !== 'pass');
        if (it) { const b = el('button', 'chip', label(it) + ' — ' + CHAT_ROLE[x.role]); b.title = T('Ouvrir la session (' + LABEL[it.state] + ')', 'Open the session (' + LABEL[it.state] + ')'); b.onclick = () => select(it.key, true); s.append(b); }
        else { const o = el('span', 'chip gone', T('session fermée — ', 'closed session — ') + CHAT_ROLE[x.role]); o.title = x.sessionId; s.append(o); }
      }
      if (s.childNodes.length) row.append(s);
      if (canWrite && chatPicking === r.chatId && !r.link) {
        const f = el('div', 'cpick'), sel = el('select');
        const o0 = el('option', null, T('➕ Nouvelle session', '➕ New session')); o0.value = 'new'; sel.append(o0);
        for (const it of chatTargets(allItems())) { const o = el('option', null, label(it) + ' — ' + LABEL[it.state]); o.value = it.sessionId; sel.append(o); }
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
      if (canSend && chatReplying.has(r.chatId)) {
        const f = el('div', 'creply'); f.dataset.chat = r.chatId;
        const ta = el('textarea'); ta.placeholder = T('Ta réponse à ' + (r.label || 'ce chat') + '…', 'Your reply to ' + (r.label || 'this chat') + '…'); ta.value = chatDrafts.get(r.chatId) || ''; ta.spellcheck = true;
        ta.oninput = () => chatDrafts.set(r.chatId, ta.value);
        const rb = el('div', 'rb'), busy = chatSending === r.chatId;
        const ok = el('button', null, busy ? T('Envoi…', 'Sending…') : T('Envoyer', 'Send')); ok.disabled = !!chatSending; ok.title = T('Poste ce message dans Teams, en ton nom  ( Ctrl+Entrée )', 'Posts this message in Teams, on your behalf  ( Ctrl+Enter )'); ok.onclick = () => chatSend(r.chatId);
        const no = el('button', null, T('Annuler', 'Cancel')); no.title = T('Referme sans envoyer (le brouillon est gardé)  ( Échap )', 'Closes without sending (the draft is kept)  ( Esc )'); no.onclick = () => { chatReplying.delete(r.chatId); renderChats(); };
        rb.append(ok, no, el('span', 'tx', T('part dans Teams en ton nom, tel quel · Ctrl+Entrée pour envoyer', 'goes to Teams on your behalf, as is · Ctrl+Enter to send')));
        f.append(ta, rb); row.append(f);
      }
      box.append(row);
    }
  }
  main.append(box); main.scrollTop = keep;
  if (focId) { const ta = main.querySelector('.creply[data-chat="' + CSS.escape(focId) + '"] textarea'); if (ta) { ta.focus(); try { ta.setSelectionRange(sel[0], sel[1]); } catch {} } }
}

// ── Lanceur (🤖) : supervision des claude -p du diagnostic automatique — santé, runs en cours, tickets qui attendent,
// runs récents par phase avec leurs fichiers (texte brut / captures) et la conversation à rouvrir. Rafraîchi toutes les 10 s. ──
let launchMode = false, launchData = null, launchHours = 48, launchTimer = null, launchView = null, launchViewText = null, launchFilter = '';
const STAGE_FR = { 'pr-awaiting-approval':T('PR en attente de validation', 'PR awaiting approval'), 'pr-review':T('le lanceur travaille la PR', 'launcher working on the PR'), 'delivering':T('livraison en cours', 'delivery in progress'), 'deploying':T('en déploiement', 'deploying'), 'dev-failed':T('dev en échec', 'dev failed'), 'diagnosis-held':T('diagnostic posé', 'diagnosis posted'),
  'in-production':T('en production', 'in production'), 'diagnosis-skipped':T('diagnostic écarté', 'diagnosis skipped'), 'dev-abandoned':T('dev abandonné', 'dev abandoned'), 'pr-closed':T('PR fermée', 'PR closed'),
  'diagnosing':T('diagnostic en cours', 'diagnosis in progress'), 'diagnosis-failed':T('diagnostic en échec', 'diagnosis failed'), 'dev-queued':T('dev en file', 'dev queued'), 'dev-running':T('dev en cours', 'dev in progress'),
  'deploy-failed':T('déploiement en échec', 'deployment failed'), 'deploy-unknown':T('pas vue en production', 'not seen in production'), 'rollback-requested':T('retour arrière demandé', 'rollback requested'), 'reverting':T('retour arrière en cours', 'rollback in progress') };
const PHASE_FR = { diagnostic:T('diagnostic', 'diagnosis'), go:'go', dev:'dev', recette:T('recette', 'testing'), relecture:T('relecture', 'code review'), reprise:T('reprise', 'rework'), conflit:T('conflit', 'conflict'), merge:'merge' };
function openLauncher() { if (launcherOff()) return; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); launchMode = true; setPane(true);
  clearInterval(launchTimer); launchTimer = setInterval(loadLauncher, 10000); renderList(); renderDetail(true); loadLauncher(); }
function closeLauncher() { launchMode = false; deployMode = false; setPane(false); clearInterval(launchTimer); renderDetail(true); }
async function loadLauncher() {
  if (!launchMode) { clearInterval(launchTimer); return; }
  // Les demandes (en tête de l'écran) viennent des mêmes données que la liste : relues avec lui.
  try { const [l] = await Promise.all([fetch('/api/launcher?hours=' + launchHours, { cache:'no-store' }).then(r => r.json()), loadRuns()]); launchData = l; if (launchMode) renderLauncher(); } catch { say(T('lanceur illisible', 'could not read the launcher')); }
}
async function viewLaunchFile(dir, name) {
  const key = dir + '/' + name; if (launchView === key) { launchView = null; launchViewText = null; return renderLauncher(); }
  launchView = key; launchViewText = name.endsWith('.png') ? null : '…'; renderLauncher();
  if (!name.endsWith('.png')) { try { launchViewText = await (await fetch('/api/launcher/file?path=' + encodeURIComponent(dir + '\\' + name), { cache:'no-store' })).text(); } catch { launchViewText = T('(illisible)', '(unreadable)'); } renderLauncher(); }
}
async function openRunConversation(r) {
  if (!r.sessionId) return say(T('identifiant de session inconnu pour ce run', 'unknown session id for this run'));
  if (!await ask(T('Rouvrir la conversation du run ' + (PHASE_FR[r.phase] || r.phase) + ' de HD-' + r.hd + ' dans un nouvel onglet (claude --resume) ?\n\nPour l’inspecter ou la questionner. Le lanceur ne la reprend pas : ce que tu y fais ne change pas son run.', 'Reopen the conversation of the ' + (PHASE_FR[r.phase] || r.phase) + ' run of HD-' + r.hd + ' in a new tab (claude --resume)?\n\nTo inspect or question it. The launcher does not resume it: what you do there does not change its run.'), T('Rouvrir', 'Reopen'))) return;
  // Le refus reste sous les boutons du run (runRefusal) : la ligne d'état, en haut de page, ne le garde que 5 s.
  let err = null;
  try { const x = await post('/api/reopen?id=' + r.sessionId); err = x.error || null; say(err ? T('refusé : ', 'refused: ') + err : T('onglet ouvert — la session s’affiche ici dès qu’elle est listée', 'tab opened — the session shows here as soon as it is listed')); } catch { err = T('échec de la demande', 'request failed'); say(err); }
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
  const w = runOpening, a = runOpenStep(w, data && data.sessions, whereNow(), Date.now());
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
  if (!L) { main.append(el('div', 'meta', T('chargement…', 'loading…'))); return; }
  if (!L.present) { main.append(el('div', 'empty', T('Lanceur absent de ce poste.', 'No launcher on this machine.'))); return; }
  // D'abord les DEMANDES, rangées par qui a la main ; l'état du lanceur lui-même (santé, erreurs, runs) vient après.
  inboxSection(main);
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
  const running = L.runs.filter(r => r.running);
  const tr = el('div', 'tile busy'); tr.append(el('b', null, running.length), el('span', null, T('run(s) en cours', 'run(s) in progress'))); tiles.append(tr);
  const tw = el('div', 'tile ask'); tw.append(el('b', null, L.waiting.length), el('span', null, T('ticket(s) qui attendent', 'waiting ticket(s)'))); tiles.append(tw);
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
    const c = el('div', 'fhit busy'); const t = el('div', 'ft'); t.append(el('span', 'dot'), el('span', null, 'HD-' + r.hd + ' · ' + (PHASE_FR[r.phase] || r.phase) + ' — ' + (r.title || '')), el('span', 'n', T('depuis ', 'for ') + ago(L.now - r.at) + (r.tokens ? ' · ' + ktok(r.tokens) : '') + ' · pid ' + r.pid)); c.append(t);
    if (r.reply) c.append(el('div', 'snip', tailOf(r.reply).slice(-400)));
    if (r.liveSessionId) { const a = el('div', 'actions'); const b = el('button', null, T('Voir la session', 'View the session')); b.onclick = () => select(r.liveSessionId, true); a.append(b); c.append(a); }
    main.append(c);
  }
  // Tickets qui attendent
  main.append(el('h2', null, T('Tickets qui attendent — ', 'Waiting tickets — ') + L.waiting.length));
  if (L.waiting.length) {
    const w = el('div', 'tablewrap'), tb = el('table'), hr = el('tr'); [T('Depuis', 'Since'), 'Ticket', T('Étape', 'Stage'), T('Attend', 'Waiting on'), 'PR', T('Détail', 'Detail')].forEach(h => hr.append(el('th', null, h))); tb.append(hr);
    for (const x of L.waiting) { const r = el('tr'); r.append(el('td', null, x.since ? T('il y a ' + ago(L.now - x.since), ago(L.now - x.since) + ' ago') : ''), el('td', null, 'HD-' + x.hd + ' ' + (x.title || '')), el('td', null, STAGE_FR[x.stage] || x.stage), el('td', null, x.waitingOn || ''));
      const pc = el('td'); if (x.prUrl && /^https:\/\/github\.com\//.test(x.prUrl)) { const a = el('a', null, '#' + x.prNumber); a.href = x.prUrl; a.target = '_blank'; a.rel = 'noopener'; pc.append(a); } r.append(pc, el('td', null, x.detail || '')); tb.append(r); }
    w.append(tb); main.append(w);
  } else main.append(el('div', 'empty', T('Aucun.', 'None.')));
  // Décisions de la Tech en attente (carte ✅ sous la dernière note) : ouvrir le run pour trancher
  const decs = L.decisions || [];
  main.append(el('h2', null, T('Décisions de la Tech en attente — ', 'Pending tech decisions — ') + decs.length));
  if (decs.length) {
    const w = el('div', 'tablewrap'), tb = el('table'), hr = el('tr'); [T('Depuis', 'Since'), 'Ticket', T('Carte', 'Card'), 'Question', ''].forEach(h => hr.append(el('th', null, h))); tb.append(hr);
    for (const x of decs) { const f = decisionForm(x); const r = el('tr');
      r.append(el('td', null, x.since ? T('il y a ' + ago(L.now - x.since), ago(L.now - x.since) + ' ago') : ''), el('td', null, 'HD-' + x.hd + ' ' + (x.title || '')), el('td', null, f.title), el('td', null, f.question));
      const c = el('td'); const b = el('button', null, T('Trancher', 'Decide')); b.onclick = () => openRun(String(x.hd)); c.append(b); r.append(c); tb.append(r); }
    w.append(tb); main.append(w);
  } else main.append(el('div', 'empty', T('Aucune.', 'None.')));
  // Runs récents
  const hh = el('h2', null, 'Runs — ' + (launchHours <= 48 ? T('48 dernières heures', 'last 48 hours') : T('7 derniers jours', 'last 7 days')) + ' · ' + L.runs.length + ' '); const sw = el('a', null, launchHours <= 48 ? T('voir 7 jours', 'show 7 days') : T('revenir à 48 h', 'back to 48 h')); sw.href = '#'; sw.style.textTransform = 'none'; sw.style.fontWeight = '400';
  sw.onclick = e => { e.preventDefault(); launchHours = launchHours <= 48 ? 168 : 48; launchData = null; renderLauncher(); loadLauncher(); }; hh.append(sw); main.append(hh);
  const fi = el('input'); fi.className = 'lfilter'; fi.placeholder = T('filtrer : HD, titre, phase, résultat…', 'filter: ticket, title, phase, outcome…'); fi.value = launchFilter; fi.oninput = () => { launchFilter = fi.value; renderLauncher(); const n = document.querySelector('.lfilter'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }; main.append(fi);
  const toks = norm(launchFilter).split(/\s+/).filter(Boolean);
  const runs = L.runs.filter(r => toks.every(t => norm(['HD-' + r.hd, r.title, r.phase, r.outcome, r.verdict, r.detail, r.stage].join(' ')).includes(t)));
  const list = el('div', 'lruns');
  for (const r of runs) {
    const ok = /^(posted|ready|pr-open|merged|ok|success|done|in-production)$/i.test(r.outcome || '') && r.verdict !== 'a-reprendre';
    const ko = /fail|abandon|error|refus|denied/i.test((r.outcome || '') + ' ' + (r.verdict || ''));
    const row = el('div', 'lrun ' + (r.running ? 'busy' : ko ? 'waiting' : ok ? 'done' : 'idle'));
    const h = el('div', 'lh');
    h.append(el('span', 'dot'), el('span', 'lt', new Date(r.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })), el('span', 'lp', PHASE_FR[r.phase] || r.phase),
             el('span', 'lx', 'HD-' + r.hd + ' — ' + (r.title || '')),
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
      if (name.endsWith('.png')) { const img = el('img', 'lview'); img.src = '/api/launcher/file?path=' + encodeURIComponent(r.dir + '\\' + name); row.append(img); }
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
// inboxOf est PURE (testée : server/test/page-inbox.test.ts) : éléments de la liste → { mine, moving, rest }. Qui a la
// main vient de la vue du serveur (run.view.ball) ; la page y ajoute ce qu'elle seule sait : le « à toi » des cartes
// (it.todo), le sujet repris dans une session (it.carried) et la carte répondue que le lanceur n'a pas encore lue
// (it.answered) : elle lui rend la main, même sur une demande en production.
const TODO_ORDER = ['question', 'refused', 'pr', 'go', 'scope', 'close', 'manual', 'other'];
function inboxOf(items, now) {
  const mine = [], moving = [], rest = [];
  for (const it of items || []) {
    if (!it || it.kind !== 'run' || !it.run) continue;
    const r = it.run, v = r.view || {}, w = it.wait || null;
    const row = { it, hd: String(r.hd), since: (w && w.since) || it.since || r.at || now, why: String((w && w.detail) || r.detail || '') };
    if (it.todo) mine.push({ ...row, kind: TODO_ORDER.includes(it.todo.kind) ? it.todo.kind : 'other', pill: it.todo.text });
    else if (r.running) moving.push({ ...row, kind: 'running', since: r.at || now });
    else if (it.carried) moving.push({ ...row, kind: 'session', pill: it.carried.text });
    else if (v.ball === 'launcher' || it.answered) moving.push({ ...row, kind: w && w.dropped ? 'ordered' : 'launcher' });
    else rest.push({ ...row, kind: v.ball === 'done' ? 'done' : v.ball === 'other' ? 'other' : 'none' });
  }
  mine.sort((a, b) => TODO_ORDER.indexOf(a.kind) - TODO_ORDER.indexOf(b.kind) || a.since - b.since);
  moving.sort((a, b) => b.since - a.since); rest.sort((a, b) => b.since - a.since);
  return { mine, moving, rest };
}
// Ce que tu as RÉPONDU : les ordres et les réponses aux cartes passés par cette page (journal du serveur, `given` de
// /api/launcher), plus ce qui se lit dans les runs quand l'ordre est venu d'ailleurs (carte du ticket, GitHub) : un
// run `go`, `merge` ou `abandon` est la trace d'un feu vert, d'une livraison ou d'un abandon. Un run qui suit de près
// un ordre du journal est le même geste : il n'est pas répété. givenRows est PURE (testée : server/test/page-inbox.test.ts) :
// la plus récente d'abord, 7 jours au plus.
const GIVEN_RUN = { go: ['go', 'answer', 'decide'], merge: ['merge'], abandon: ['abandon', 'close'] };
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
const GIVEN_FR = { go:T('▶ Feu vert donné', '▶ Go-ahead given'), merge:T('🚀 Livraison demandée', '🚀 Delivery requested'), review:T('🔎 Relecture demandée', '🔎 Review requested'), rework:T('🔁 Reprise demandée', '🔁 Rework requested'),
  'recette-skip':T('⏭ Recette sautée', '⏭ Testing skipped'), abandon:T('🗑️ Sujet abandonné', '🗑️ Subject dropped'), close:T('✔ Demande close sans correctif', '✔ Request closed without a fix'),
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
  return STAGE_FR[v.stage] || v.stage || it.outcome || '';
}
// Ouvrir le détail d'une demande SUR un geste : le formulaire de l'ordre est déjà déplié (confirmation de livraison,
// consigne du feu vert, mot de clôture) — rien ne part sans le bouton du formulaire.
function openRunWith(it, order) {
  orderUi = { key: it.key, open: order, text: order === 'close' ? CLOSE_WORD : '', busy: false, result: null, diff: null };
  if (launchMode) closeLauncher();
  runPick.delete(it.key); select(it.key, true);
  setTimeout(() => { const o = $('orders'); if (o && o.scrollIntoView) o.scrollIntoView({ block:'center' }); }, 80);
}
const TODO_GROUP_FR = { question:T('❓ Questions pour toi', '❓ Questions for you'), refused:T('⚠ Livraisons refusées', '⚠ Refused deliveries'), pr:T('🚀 PR à valider', '🚀 PRs to approve'), go:T('▶ Feux verts attendus', '▶ Go-aheads awaited'),
  close:T('✔ Rien à corriger — à clore', '✔ Nothing to fix — to close'), manual:T('🔧 Gestes manuels à faire', '🔧 Manual actions needed'), other:T('👉 Suite à décider', '👉 Next step to decide') };
const QUICK_FR = { merge:T('🚀 Livrer…', '🚀 Ship…'), go:T('▶ Feu vert…', '▶ Go-ahead…'), close:T('✔ Clore…', '✔ Close…') };
function inboxRow(x, now, aside) {
  const it = x.it, r = it.run, mine = !!it.todo;
  const c = el('div', 'irow ' + (aside ? 'idle' : x.kind === 'refused' ? 'waiting' : mine ? 'ask' : it.look || 'idle'));
  const txt = el('div', 'it'), h = el('div', 'ih');
  if (x.pill) h.append(el('span', 'todo ' + x.kind, x.pill));
  { const s = standingOf(r.hd); if (s && (s.state === 'armed' || s.state === 'firing')) { const t = el('span', 'todo resumed', T('🤖 livraison seule', '🤖 ships unattended')); t.title = standingText(s).text; h.append(t); } }
  h.append(el('span', 'ix', 'HD-' + r.hd + (r.title ? ' — ' + r.title : '')),
    el('span', 'iw', mine ? T('attend depuis ' + ago(now - x.since), 'waiting for ' + ago(now - x.since)) : r.running ? T('depuis ' + ago(now - x.since), 'for ' + ago(now - x.since)) : T('il y a ' + ago(now - x.since), ago(now - x.since) + ' ago')));
  txt.append(h);
  // Ce que le lanceur dit de l'attente, puis le chemin parcouru ; un run en cours : ce qu'il fait maintenant.
  const why = it.wait && it.wait.detail ? String(it.wait.detail) : '';
  const sub = el('div', 'id', r.running ? runSub(it) : [why, it.runCount > 1 ? phaseChain(it.phases) : RUN_FR[r.phase] || r.phase, plural(it.runCount || 1, 'run', 'runs') + (it.costTotal != null ? ' · ' + money(it.costTotal) : '')].filter(Boolean).join(' · '));
  const a = prLink(it); if (a) { a.onclick = e => e.stopPropagation(); sub.append(' · ', a); }
  txt.append(sub); c.append(txt);
  const acts = el('div', 'ia');
  // Le geste attendu, à un clic : il ouvre le détail sur son formulaire (jamais un ordre parti depuis la liste).
  const quick = !mine || aside || (it.cards && it.cards.length) ? null : { pr:'merge', go:'go', close:'close' }[x.kind];
  if (quick && canWrite && viewOf(it).orders.includes(quick)) { const b = el('button', 'primary', QUICK_FR[quick]); b.onclick = e => { e.stopPropagation(); openRunWith(it, quick); }; acts.append(b); }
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
function inboxSection(main) {
  if (!data || !runData) return;
  const now = Date.now(), items = allItems().filter(it => it.kind === 'run'), box = inboxOf(items, now), aside = inboxOf(runGroup().aside, now).mine;
  const given = givenRows(runData.given, runData.runs, now), byHd = new Map(items.map(it => [String(it.run.hd), it]));
  const tiles = el('div', 'tiles');
  const tile = (look, n, text, id) => { const t = el('button', 'tile ' + look + (n ? '' : ' zero')); t.type = 'button'; t.append(el('b', null, n), el('span', null, text)); t.onclick = () => { const s = document.getElementById(id); if (s) { if (s.tagName === 'DETAILS') s.open = true; s.scrollIntoView({ block:'start' }); } }; tiles.append(t); };
  tile('ask', box.mine.length, T('à toi', 'for you'), 'ibx-mine'); tile('busy', box.moving.length, T('chez le lanceur', 'with the launcher'), 'ibx-moving');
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
  const hg = el('h2', 'ibx-h', T('✅ Tes réponses — 7 derniers jours — ', '✅ Your answers — last 7 days — ') + given.length); hg.id = 'ibx-given'; main.append(hg);
  if (!given.length) main.append(el('div', 'empty', T('Aucun ordre ni réponse donnés.', 'No order or answer given.')));
  const grow = x => {
    const it = byHd.get(x.hd), l = givenLine(x), run = (runData.runs || []).find(r => String(r.hd) === x.hd), title = (it && it.run.title) || (run && run.title) || '';
    // Demande sortie de la liste (livrée hier, close) : son étape se lit encore sur son dernier run.
    const d = el('div', 'notif done'), state = requestNow(it) || (run && run.view && (STAGE_FR[run.view.stage] || run.view.stage)) || '';
    d.append(el('span', 'dot'), el('span', 'when', new Date(x.at).toLocaleString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })),
      el('span', 'nt', l.head + ' · HD-' + x.hd + (title ? ' — ' + title : '')));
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
  if (!canWrite || REMOTE || chainUi.busy) return;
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
  const steps = chainOf(L), can = canWrite && !REMOTE;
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
      title: 'HD-' + r.hd + ' · ' + r.phase + (r.title ? ' — ' + r.title : ''), outcome: r.running ? T('en cours', 'running') : pending ? T('résultat attendu du lanceur', 'awaiting the launcher’s result') : o,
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
let runData = null, runTimer = null, runsRead = false, heldRun = null;   // runsRead : 1re lecture faite (une adresse ?sel=hd:… attend jusque-là)
const midnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Module « launcher » éteint (dit par data.modules ; absent, chez l'ancien serveur PowerShell : allumé).
const launcherOff = () => !!(data && data.modules && !data.modules.launcher);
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
    const raw = await (await fetch('/api/launcher?hours=24&requests=1', { cache:'no-store' })).text(), r = JSON.parse(raw), text = raw.replace(/"now":[0-9]+/, ''), moved = runText !== null && text !== runText;
    runText = text; runData = r && r.present ? r : null; runsRead = true; if (data) { renderList(); renderDetail(); }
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
// Session OUVERTE (onglet) qui porte une demande de cadrage : son numéro est cité dans le titre, le sujet actuel ou les
// derniers messages tapés. PURE (testée par server/test/page-pure.test.ts) : numéro de la demande de cadrage, sessions
// ouvertes → l'identifiant de la session, ou null. Un numéro plus long qui commence pareil n'est pas le même.
function scopingSession(ticket, open) {
  if (!/^\d{4,10}$/.test(String(ticket || ''))) return null;
  const re = new RegExp('HD-' + ticket + '(?!\\d)', 'i');
  for (const s of open || []) {
    if (!s || s.headless || !s.sessionId) continue;
    if (re.test([s.title, s.name, s.topicHd, ...(s.prompts || []).map(p => p && p.text)].filter(Boolean).join('\n'))) return s.sessionId;
  }
  return null;
}
// Session OUVERTE (onglet) qui a repris le SUJET d'une demande du lanceur par le formulaire « Nouvelle session »
// (« Reprendre dans une session neuve », « Confier le geste », dev en échec ou abandonné) : ce n'est pas la conversation
// d'un run, rien ne la reliait donc à la demande, qui restait « à toi » sans la citer. Ces formulaires posent un tag
// `fonction` (TAKEN_FN), qui suit la session d'une passation à l'autre ; une session qui cite seulement le numéro — on y
// parle de la demande — n'est pas une reprise. PURE (testée par server/test/page-pure.test.ts) : numéro de la demande,
// sessions ouvertes → l'identifiant de la session, ou null. Un numéro plus long qui commence pareil n'est pas le même.
const TAKEN_FN = ['reprise-demande', 'geste-confie', 'dev-en-echec', 'dev-abandonne'];
function takeoverSession(hd, open) {
  if (!/^\d{4,10}$/.test(String(hd || ''))) return null;
  const re = new RegExp('HD-' + hd + '(?!\\d)', 'i');
  for (const s of open || []) {
    if (!s || s.headless || !s.sessionId) continue;
    const tags = s.tags || [];
    if (!tags.some(t => t && t.axis === 'fonction' && TAKEN_FN.includes(t.v))) continue;
    if (re.test([s.title, s.name, s.topicHd, ...tags.map(t => t && t.axis === 'hd' && t.v), ...(s.prompts || []).map(p => p && p.text)].filter(Boolean).join('\n'))) return s.sessionId;
  }
  return null;
}
// Le chemin INVERSE : la demande du lanceur que porte une session, pour la dire sur sa fiche (numéro en lien vers le
// ticket, étape chez le lanceur). La conversation d'un run rouverte dans un onglet porte la demande de ce run ; une
// session qui a repris le sujet (tag TAKEN_FN, la règle de takeoverSession) porte la première demande qu'elle cite que
// le lanceur connaît — titre, tags, sujet actuel, puis messages tapés —, à défaut la première citée. PURE (testée par
// server/test/page-pure.test.ts) : session, runs et attentes de /api/launcher → { hd, title, stage, phase, listed } ou
// null. `phase` : run en cours ; `listed` : le lanceur a un run de la demande dans sa vue. Session de ce poste seulement.
function sessionRequest(it, runs, waiting) {
  if (!it || it.machine || !it.sessionId) return null;
  const list = runs || [], waits = waiting || [];
  const own = list.find(r => r && r.sessionId === it.sessionId);
  let hd = own ? String(own.hd) : null;
  if (!hd) {
    const tags = it.tags || [];
    if (!tags.some(t => t && t.axis === 'fonction' && TAKEN_FN.includes(t.v))) return null;
    const cited = [];
    for (const s of [it.title, it.name, ...tags.map(t => t && t.axis === 'hd' && t.v), it.topicHd, ...(it.prompts || []).map(p => p && p.text)])
      for (const m of String(s || '').matchAll(/HD-(\d{4,10})(?!\d)/gi)) if (!cited.includes(m[1])) cited.push(m[1]);
    hd = cited.find(n => list.some(r => r && String(r.hd) === n) || waits.some(w => w && String(w.hd) === n)) || cited[0] || null;
  }
  if (!hd) return null;
  const mine = list.filter(r => r && String(r.hd) === hd).sort((a, b) => b.at - a.at), run = mine.find(r => r.running) || mine[0] || null;
  const w = waits.find(x => x && String(x.hd) === hd) || null;
  return { hd, title: (run && run.title) || (w && w.title) || '', stage: (run && ((run.view && run.view.stage) || run.stage)) || (w && w.stage) || null,
    phase: run && run.running ? run.phase || null : null, listed: !!run };
}
// La demande de la session, sur la ligne des tags de sa fiche : « 📨 HD-… ↗ » ouvre le ticket (ui.ticketUrl), l'étape
// qui suit ouvre la demande dans la page. Rien sans module « launcher », ni pour une demande que rien ne permet d'ouvrir.
function requestLink(it) {
  const q = runData ? sessionRequest(it, runData.runs, runData.waiting) : null; if (!q) return null;
  const url = ui().ticketUrl, known = q.listed || !!q.stage; if (!url && !known) return null;
  const box = el('span', 'hreq'), ref = '📨 HD-' + q.hd;
  if (url) { const a = el('a', null, ref + ' ↗'); a.href = url + q.hd; a.target = '_blank'; a.rel = 'noopener'; a.title = T('Ouvrir la demande dans l’outil de tickets', 'Open the request in the ticket tool') + (q.title ? ' — ' + q.title : ''); box.append(a); }
  else { const s = el('span', null, ref); if (q.title) s.title = q.title; box.append(s); }
  const state = abandonedOf(q.hd) ? T('demande close', 'request closed') : q.phase ? '⏳ ' + (RUN_FR[q.phase] || q.phase) + T(' en cours', ' running') : q.stage ? STAGE_FR[q.stage] || q.stage : '';
  if (known) {
    const a = el('a', null, state || T('voir la demande', 'view the request')); a.href = '#';
    a.title = T('Où en est la demande chez le lanceur — ouvre la demande dans la page', 'Where the request stands with the launcher — opens the request in the page');
    a.onclick = e => { e.preventDefault(); openRun(q.hd); }; box.append(' · ', a);
  }
  return box;
}
const runGroup = () => {
  const runs = runData ? runData.runs : [], waiting = runData ? runData.waiting : [], open = data ? data.sessions : [], cards = cardsOn() ? runData.cards || [] : [];
  // Les demandes VIVANTES, chacune avec tous ses runs connus : ce qui t'attend ne quitte pas la liste à minuit.
  const g = launcherGroup(shownRuns(runs, cards, midnight(), selected), waiting, open, 0);
  // Conversation d'un run reprise en session, puis passée à une session neuve (passation de contexte) : c'est la
  // neuve, encore ouverte, qui porte la suite — la demande ne redevient pas « à toi ».
  for (const x of g.items) {
    // Cadrage ouvert depuis la demande, déjà mené dans une session ouverte : la demande ne dit plus « cadrage à faire ».
    const sc = x.run.view && x.run.view.scoping; if (sc) x.scoped = scopingSession(sc, open);
    // Sujet repris dans une session neuve, encore ouverte : c'est elle qui porte la suite (runTodo).
    if (!x.run.running) x.taken = takeoverSession(x.run.hd, open);
    if (x.resumed || x.run.running || !x.run.sessionId) continue;
    const heir = handoffHeir(x.run.sessionId, data && data.handoffs);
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
  if (cards.length) return { kind:'question', text: cards.length > 1 ? T('❓ ' + cards.length + ' cartes pour toi', '❓ ' + cards.length + ' cards for you') : T('❓ Question pour toi', '❓ Question for you') };
  const t = r.view && r.view.todo;
  if (!t) return null;
  if (t.kind === 'pr') return { kind:'pr', text:T('🚀 PR à valider', '🚀 PR to approve') };
  if (t.kind === 'refused') return { kind:'refused', text:T('⚠ Livraison refusée', '⚠ Delivery refused') };
  if (t.kind === 'go') return goGiven ? null : { kind:'go', text:T('▶ Feu vert attendu', '▶ Go-ahead awaited') };
  // Le diagnostic ne conclut pas à un correctif de code : annoncer un feu vert faisait croire qu'il restait à lancer un dev.
  if (t.kind === 'close') return goGiven ? null : { kind:'close', text:T('✔ Rien à corriger — à clore', '✔ Nothing to fix — to close') };
  // Cadrage ouvert depuis la demande (la vue le porte : `scoping`) : c'est lui qui est attendu, pas un feu vert. Une
  // session ouverte qui porte la demande de cadrage (`scoped`, posé par la page : scopingSession) le mène — ce n'est
  // plus « à toi » ici, comme pour un sujet repris en session.
  if (t.kind === 'scope') {
    const sc = it.scoped || ((it.runs || []).find(x => x.scoped) || {}).scoped, n = r.view.scoping;
    if (sc) return { kind:'resumed', text:T('📐 Cadrage en cours en session', '📐 Scoping under way in a session'), sid: sc };
    return goGiven ? null : { kind:'scope', text:T('📐 Cadrage à faire' + (n ? ' : demande HD-' + n : ''), '📐 Scoping to do' + (n ? ': request HD-' + n : '')) };
  }
  const tab = (t.kind === 'manual' || t.kind === 'other') && (it.resumed || ((it.runs || []).find(x => x.resumed) || {}).resumed
    || it.taken || ((it.runs || []).find(x => x.taken) || {}).taken);
  if (tab) return { kind:'resumed', text:T('↪ Reprise en session', '↪ Taken over in a session'), sid: tab };
  if (t.kind === 'manual') return goGiven ? null : { kind:'manual', text:T('🔧 Geste manuel à faire', '🔧 Manual action needed') };
  // Question rédigée pour un collègue, pas encore partie (la vue la porte : `ask`) : c'est l'envoi qui est attendu.
  if (t.kind === 'send') { const to = r.view.ask && r.view.ask.referent; return goGiven ? null : { kind:'send', text:T('✉️ Question à envoyer' + (to ? ' à ' + to : ''), '✉️ Question to send' + (to ? ' to ' + to : '')) }; }
  return { kind:'other', text:'👉 ' + (STAGE_FR[t.stage] || t.stage) };
}
const money = v => (Math.round(v * 100) / 100).toLocaleString(LOCALE) + ' $';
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
function openDeploys() { if (deploysOff()) return; wtMode = false; hostsMode = false; reviewMode = false; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); deployMode = true; setPane(true);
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
function renderDeploys() {
  const main = $('main'), D = deployData; detailKey = '__deploys__';
  const keepScroll = main.scrollTop; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Déploiements', 'Deployments') + (D && D.label ? ' — ' + D.label : '')));
  if (!D) { main.append(el('div', 'meta', T('chargement…', 'loading…'))); return; }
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
  for (const x of vv.lines) comps.append(row(x.level, x.sha, x.name, x.text));
  if (!vv.lines.length && !D.error) comps.append(el('div', 'meta', T('aucun composant dans le relevé', 'no component in the reading')));
  main.append(comps);
  if (!D.listed) { main.append(el('div', 'meta', T('Le collecteur ne publie pas la liste des commits en attente (clé « pending » du relevé) : pas de file d’attente, d’historique ni de pastille sur les sessions.', 'The collector does not publish the list of pending commits ("pending" key of the reading): no waiting list, history or tag on sessions.'))); main.scrollTop = keepScroll; return; }
  const commitRow = (level, when, r, extra) => {
    const title = []; if (r.url) { const a = el('a', null, 'PR #' + r.pr); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; title.push(a, ' '); }
    title.push((r.url ? r.title.replace(/\s*\(#\d+\)$/, '') : r.title) || r.sha);   // le « (#123) » de fin de titre répète le lien
    const sub = [r.sha + (extra ? ' · ' + extra : '')];
    if (r.sid) { const b = el('a', null, T('→ session « ', '→ session "') + r.session + T(' »', '"')); b.href = routeUrl({ sel: r.sid }); b.onclick = e => { e.preventDefault(); select(r.sid, true); }; sub.push(' · ', b); }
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

// ── Worktrees du poste (🌿, ?view=worktrees) : tous les worktrees git des dépôts où l'on travaille, leur état, et le
// ménage des livrés. Relevé tenu par le serveur en tâche de fond (server/src/worktrees.ts), lu ici toutes les 5 s tant
// que l'écran est ouvert. La suppression est revérifiée par le serveur au moment même (jamais --force).
let wtMode = false, wtData = null, wtRaw = '', wtFilter = 'work', wtTimer = null;
const WT_RANK = { active: 0, dirty: 1, unpushed: 2, 'pr-open': 3, idle: 4, unknown: 5, stale: 6, abandoned: 7, delivered: 8, gone: 9, main: 10 };
const WT_GROUP = { active: 'work', dirty: 'work', unpushed: 'work', 'pr-open': 'work', idle: 'sleep', unknown: 'sleep', stale: 'sleep', abandoned: 'sleep', delivered: 'clean', gone: 'clean', main: 'main' };
const WT_LEVEL = { active: 'busy', dirty: 'waiting', unpushed: 'ask', 'pr-open': 'busy', idle: 'idle', unknown: 'idle', stale: 'idle', abandoned: 'closed', delivered: 'done', gone: 'closed', main: 'shell' };
// wtRows est PURE (testée par server/test/worktrees-page.test.ts) : le relevé → par dépôt, les worktrees du filtre
// ('all', 'work' en cours, 'clean' à nettoyer, 'sleep' en sommeil), du plus urgent au plus calme puis du plus récent ;
// et le compte de chaque filtre (le dossier principal d'un dépôt n'est compté nulle part, montré dans « all » seulement).
function wtRows(V, filter) {
  const counts = { all: 0, work: 0, clean: 0, sleep: 0, removable: 0 }, repos = [];
  for (const r of (V && V.repos) || []) {
    const rows = [];
    for (const w of r.worktrees || []) {
      const g = WT_GROUP[w.state] || 'sleep';
      if (g !== 'main') { counts.all++; counts[g]++; if (w.removable) counts.removable++; }
      if (filter === 'all' || g === filter) rows.push(w);
    }
    const last = w => (w.git && w.git.lastAt) || 0;
    rows.sort((a, b) => (WT_RANK[a.state] ?? 5) - (WT_RANK[b.state] ?? 5) || last(b) - last(a));
    if (rows.length) repos.push({ name: r.name, main: r.main, base: r.base, prsKnown: r.prsKnown, rows });
  }
  return { counts, repos };
}
// wtBulk est PURE (testée aussi) : les worktrees supprimables du relevé, sauf ceux déjà en file ou en cours de suppression.
function wtBulk(V) {
  const busy = new Set(((V && V.removals) || []).filter(x => x.state === 'queued' || x.state === 'running').map(x => String(x.path).toLowerCase()));
  return ((V && V.repos) || []).flatMap(r => (r.worktrees || []).filter(w => w.removable && !busy.has(String(w.path).toLowerCase())));
}
const WT_LABEL = () => ({ active: T('session ouverte', 'session open'), dirty: T('non commité', 'uncommitted'), unpushed: T('non poussé', 'unpushed'), 'pr-open': T('PR ouverte', 'open PR'),
  idle: T('en cours', 'in progress'), unknown: T('pas encore lu', 'not read yet'), stale: T('en sommeil', 'dormant'), abandoned: T('PR fermée', 'closed PR'),
  delivered: T('livré', 'delivered'), gone: T('dossier disparu', 'folder gone'), main: T('principal', 'main') });
async function loadWorktrees() {
  if (!wtMode || (document.visibilityState === 'hidden' && wtData)) return;
  try { const r = await fetch('/api/worktrees', { cache:'no-store' }); if (!r.ok) return; const raw = await r.text(), same = raw.replace(/"now":\d+,?/, ''); if (same === wtRaw) return; wtRaw = same; wtData = JSON.parse(raw); } catch { return; }
  if (wtMode) renderWorktrees();
}
function openWorktrees() { findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); wtMode = true; setPane(true);
  renderList(); renderDetail(true); loadWorktrees(); clearInterval(wtTimer); wtTimer = setInterval(loadWorktrees, 5000); }
function closeWorktrees() { wtMode = false; hostsMode = false; reviewMode = false; clearInterval(wtTimer); setPane(false); renderDetail(true); }
async function removeWorktree(w) {
  if (!canWrite || REMOTE) { say(T('suppression : sur le poste seulement', 'removal: on the machine only')); return; }
  const ok = await ask(T('Supprimer le worktree « ' + (w.branch || w.path) + ' » ?\n\n' + w.path + '\n\nLe dossier est retiré par git worktree remove, sans --force ; la branche reste. Le serveur revérifie avant : rien de non commité, aucune session ni aucun programme dedans, livré, aucune jonction.',
    'Remove the worktree "' + (w.branch || w.path) + '"?\n\n' + w.path + '\n\nThe folder is removed by git worktree remove, without --force; the branch stays. The server checks again first: nothing uncommitted, no session or program in it, delivered, no junction.'), T('Supprimer', 'Remove'), true);
  if (!ok) return;
  try {
    const r = await (await fetch('/api/worktree-remove', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ path: w.path, head: w.head }) })).json();
    say(r.error ? T('suppression refusée : ', 'removal refused: ') + r.error : T('suppression en cours…', 'removal running…'));
  } catch { say(T('serveur injoignable', 'server unreachable')); }
  wtRaw = ''; loadWorktrees();
}
// Suppression groupée : une demande par worktree, mises en file par le serveur qui les passe l'une après l'autre en
// revérifiant chacune au moment où elle passe (comme « Supprimer »). Un refus n'arrête pas les suivantes.
async function removeWorktrees(list) {
  if (!canWrite || REMOTE) { say(T('suppression : sur le poste seulement', 'removal: on the machine only')); return; }
  if (!list.length) return;
  const names = list.slice(0, 25).map(w => '• ' + (w.branch || w.path)).join('\n') + (list.length > 25 ? '\n… ' + T('et ', 'and ') + (list.length - 25) + T(' autres', ' more') : '');
  const ok = await ask(T('Supprimer ' + plural(list.length, 'worktree livré', 'worktrees livrés') + ' ?\n\n' + names + '\n\nUn par un, par git worktree remove, sans --force ; les branches restent. Le serveur revérifie chacun au moment de le supprimer ; un refus n’arrête pas les suivants.',
    'Remove ' + plural(list.length, 'delivered worktree', 'delivered worktrees') + '?\n\n' + names + '\n\nOne by one, by git worktree remove, without --force; the branches stay. The server checks each one again when its turn comes; a refusal does not stop the next ones.'), T('Tout supprimer', 'Remove all'), true);
  if (!ok) return;
  let refused = 0;
  for (const w of list) {
    try { const r = await (await fetch('/api/worktree-remove', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ path: w.path, head: w.head }) })).json(); if (r.error) refused++; }
    catch { say(T('serveur injoignable', 'server unreachable')); break; }
  }
  say(T(plural(list.length - refused, 'suppression en file', 'suppressions en file'), plural(list.length - refused, 'removal queued', 'removals queued')) + (refused ? T(' · ' + refused + ' refusée(s) d’emblée', ' · ' + refused + ' refused at once') : ''));
  wtRaw = ''; loadWorktrees();
}
function renderWorktrees() {
  const main = $('main'), V = wtData; detailKey = '__worktrees__';
  const keepScroll = main.scrollTop; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Worktrees du poste', 'Worktrees on this machine')));
  if (!V) { main.append(el('div', 'meta', T('chargement…', 'loading…'))); return; }
  if (V.off) { main.append(el('div', 'empty', T('Relevé tenu par le serveur principal du poste seulement : ouvre sa page.', 'Read by the machine’s main server only: open its page.'))); return; }
  const now = V.now || Date.now() - skew;
  main.append(el('div', 'meta', (V.at ? T('Relevé il y a ', 'Read ') + ago(now - V.at) + T('', ' ago') : T('Premier relevé en cours (quelques minutes pour un gros dépôt)', 'First reading running (a few minutes for a large repository)'))
    + (V.scanning && V.at ? T(' · relecture en cours', ' · reading again') : '') + T(' · dépôts déduits des dossiers du poste et des sessions', ' · repositories found from the machine’s folders and sessions')));
  const { counts, repos } = wtRows(V, wtFilter), labels = WT_LABEL();
  const tiles = el('div', 'tiles');
  for (const [k, lv, txt] of [['work', 'busy', T('en cours', 'in progress')], ['clean', 'done', T('à nettoyer', 'to clean up') + (counts.removable !== counts.clean ? ' (' + counts.removable + T(' supprimables', ' removable') + ')' : '')], ['sleep', 'idle', T('en sommeil', 'dormant')], ['all', 'shell', T('tous', 'all')]]) {
    const b = el('button', 'tile ' + lv + (wtFilter === k ? ' on' : '') + (counts[k] ? '' : ' zero')); b.type = 'button';
    b.append(el('b', null, counts[k]), el('span', null, txt)); b.onclick = () => { wtFilter = k; renderWorktrees(); };
    tiles.append(b);
  }
  main.append(tiles);
  const bulk = wtBulk(V);
  if (bulk.length && canWrite && !REMOTE && (wtFilter === 'clean' || wtFilter === 'all')) {
    const b = el('button', 'danger', T('Supprimer les ' + bulk.length + ' livrés', 'Remove the ' + bulk.length + ' delivered')); b.type = 'button';
    b.title = T('Tous les worktrees supprimables, un par un, revérifiés chacun par le serveur', 'Every removable worktree, one by one, each checked again by the server');
    b.onclick = () => removeWorktrees(bulk); const bar = el('div', 'wtbulk'); bar.append(b); main.append(bar);
  }
  const removals = new Map((V.removals || []).map(x => [x.path.toLowerCase(), x]));
  if (!repos.length) main.append(el('div', 'empty', V.at ? T('aucun worktree dans ce filtre', 'no worktree in this filter') : T('lecture en cours…', 'reading…')));
  for (const r of repos) {
    main.append(el('h2', null, r.name + ' (' + r.rows.length + ')'));
    const sub = [short(r.main) || r.main]; if (r.base) sub.push('base ' + r.base); if (!r.prsKnown) sub.push(T('PR inconnues (gh absent ou pas encore lues)', 'PRs unknown (no gh, or not read yet)'));
    main.append(el('div', 'meta', sub.join(' · ')));
    const box = el('div', 'notifs');
    for (const w of r.rows) {
      const d = el('div', 'notif wtrow ' + (WT_LEVEL[w.state] || 'idle')); d.style.cursor = 'default';
      const nt = el('span', 'nt'); nt.append(w.branch || (w.detached ? T('(détaché) ', '(detached) ') + (w.head || '').slice(0, 7) : short(w.path)));
      nt.append(el('span', 'tag wt-' + w.state, labels[w.state] || w.state));
      if (w.pr) { const a = el('a', 'tag ' + (w.pr.state === 'MERGED' ? 'merged' : w.pr.state === 'OPEN' ? (w.pr.draft ? 'draft' : 'open') : 'closedpr'), 'PR #' + w.pr.number); a.href = w.pr.url; a.target = '_blank'; a.rel = 'noopener'; nt.append(a); }
      if (w.locked !== null && w.locked !== undefined) { const t = el('span', 'tag', '🔒'); t.title = T('verrouillé', 'locked') + (w.locked ? ' : ' + w.locked : ''); nt.append(t); }
      const nx = el('span', 'nx');
      const g = w.git, bits = [w.why];
      if (g && g.behind) bits.push(T(g.behind + ' en retard sur sa branche distante', g.behind + ' behind its remote branch'));
      bits.push(short(w.path) || w.path);
      nx.append(bits.join(' · '));
      if (g && g.lastSubject) nx.append(el('div', 'wtlast', '« ' + g.lastSubject + ' »'));
      const acts = el('div', 'wtacts');
      for (const s of w.sessions || []) { const a = el('a', null, '→ ' + (s.title || s.sessionId.slice(0, 8))); a.href = routeUrl({ sel: s.sessionId }); a.onclick = e => { e.preventDefault(); select(s.sessionId, true); }; acts.append(a); }
      if (!w.main && w.prunable === null && canWrite) { const b = el('button', null, T('+ Session ici', '+ Session here')); b.type = 'button'; b.title = T('Nouvelle session dans ce worktree', 'New session in this worktree'); b.onclick = () => openNew(null, null, w.path); acts.append(b); }
      if (w.prunable === null) { const b = el('button', null, T('Relire le diff', 'Review the diff')); b.type = 'button'; b.title = T('Ce que cette branche a changé, fichier par fichier', 'What this branch changed, file by file'); b.onclick = () => openReview(w.path, { view: 'worktrees' }); acts.append(b); }
      const cp = el('button', null, T('Copier le chemin', 'Copy path')); cp.type = 'button';
      cp.onclick = () => navigator.clipboard.writeText(w.path).then(() => say(T('chemin copié', 'path copied')), () => say(T('copie refusée par le navigateur', 'copy refused by the browser')));
      acts.append(cp);
      const rm = removals.get(String(w.path).toLowerCase());
      if (rm && rm.state === 'running') acts.append(el('span', 'meta', T('suppression en cours…', 'removal running…')));
      else if (rm && rm.state === 'queued') acts.append(el('span', 'meta', T('suppression en file…', 'removal queued…')));
      else if (w.removable && canWrite && !REMOTE) { const b = el('button', 'danger', T('Supprimer', 'Remove')); b.type = 'button'; b.onclick = () => removeWorktree(w); acts.append(b); }
      if (rm && rm.state === 'error') acts.append(el('span', 'wterr', T('suppression refusée : ', 'removal refused: ') + rm.error));
      nx.append(acts);
      d.append(el('span', 'dot'), el('span', 'when', g && g.lastAt ? T('il y a ', '') + ago(now - g.lastAt) + T('', ' ago') : ''), nt, nx);
      box.append(d);
    }
    main.append(box);
  }
  main.scrollTop = keepScroll;
}

// ── Relecture du diff (?view=review&dir=…, touche v) : ce qu'une branche a changé, pour le relire sans quitter la page.
// Ouverte depuis une session (bloc git du détail) ou depuis une ligne de l'écran Worktrees, même sans session dedans.
// Quatre périmètres : « Branche » (commité depuis la branche principale — ce que porte la pull request), « Non
// commité », « Commits » (un commit de la branche, ou une plage) et « Dernier tour » (ce que la session a écrit par
// ses outils depuis le dernier message reçu, lu dans son transcript : offert quand une session travaille dans le
// dossier ; les modifications y sont montrées l'une après l'autre, et ce qu'une commande shell a changé n'y est pas). Le serveur donne d'abord la liste des fichiers (/api/review), puis le diff d'un fichier quand on l'ouvre
// (/api/review/file) : lecture seule, rien n'est modifié dans le dépôt (server/src/review.ts). Pas de relecture
// automatique : on garde sa place dans le diff ; « Actualiser » relit.
// COMMENTAIRES : un clic sur un numéro de ligne la sélectionne (Maj+clic étend, dans un même bloc), « Commenter »
// (touche c) ouvre la saisie. Les commentaires vivent dans le navigateur (localStorage, par dossier) tant qu'ils ne
// sont pas envoyés ; chacun garde les lignes commentées : si elles ne sont plus là telles quelles, il est marqué
// « périmé », jamais supprimé. « Envoyer » les écrit tous dans un fichier Markdown joint (/api/upload) puis tape dans
// la session UNE ligne qui lui dit de le lire (/api/send, avec ses garde-fous : invite vide, ni dialogue ni menu).
// Refusé : rien n'est perdu, les commentaires restent. La page ne publie rien sur la pull request.
let reviewMode = false, rvDir = null, rvFrom = null, rvScope = 'branch', rvList = null, rvFile = null, rvDiff = null, rvSeq = 0, rvAll = false;
let rvNotes = [], rvSel = null, rvEdit = null, rvTarget = null, rvSending = false;
let rvC1 = null, rvC2 = null;                                   // périmètre « commits » : plage choisie (c1 le plus ancien)
// LIEUX DE LA SESSION (/api/review/places, server/src/review-places.ts) : une session lancée dans un worktree partagé
// ou dans la copie principale écrit souvent dans un worktree qu'elle crée à côté. Ouverte depuis une session (lien,
// touche v, palette), la relecture demande donc d'abord ses lieux — worktrees où elle a écrit, worktree de sa pull
// request, son dossier git — et s'ouvre dans celui que le serveur propose ; une rangée permet de passer de l'un à
// l'autre. Un lieu choisi à la main est gardé pour la session, dans l'onglet. La session d'origine (rvFrom) reste
// celle dont on lit le tour et à qui partent les commentaires.
let rvPlaces = null, rvPlacesFor = null, rvPlacesSeq = 0;
// PULL REQUEST SANS WORKTREE (lieu « gone ») : rvPr est son numéro, rvDir le dossier principal de son dépôt. Le
// serveur la lit dans les objets git (&pr=…) : « Branche » et « Commits » seulement, ni fichier de travail ni tour.
let rvPr = null;
// rvPlacePick est PURE (testée par server/test/review-places-page.test.ts) : le lieu à ouvrir — celui choisi à la
// main (son identifiant) s'il est encore offert, sinon celui que le serveur propose ; null : rester où l'on est.
function rvPlacePick(P, stored) {
  const ps = (P && P.places) || [];
  const has = id => (id ? ps.find(p => p.id === id) : null);
  return has(stored) || has(P && P.open) || null;
}
// rvPlaceWhy est PURE (testée) : pourquoi ce lieu est offert, en clair. W : les libellés dans la langue de la page.
function rvPlaceWhy(p, W) {
  const out = [];
  if (p.files) out.push(W.wrote(p.files));
  if (p.pr) out.push(p.gone ? W.gone(p.pr) : W.pr(p.pr));
  if (p.home) out.push(W.home);
  return out.join(' · ');
}
const RV_PLACE_WORDS = () => ({ wrote: n => T('la session y a écrit ' + plural(n, 'fichier', 'fichiers'), 'the session wrote ' + plural(n, 'file', 'files') + ' there'),
  pr: n => T('branche de la PR #' + n, 'branch of PR #' + n), gone: n => T('PR #' + n + ' sans worktree sur ce poste : lue dans le dépôt', 'PR #' + n + ' with no worktree on this machine: read from the repository'), home: T('dossier git de la session', 'the session’s git folder') });
const RV_MAX_ROWS = 3000;
// rvParse est PURE (testée par server/test/review-page.test.ts) : le diff unifié d'un fichier → ses lignes, chacune
// avec son type ('h' en-tête de bloc, 'c' contexte, 'a' ajout, 'd' retrait, 'm' remarque de git) et ses numéros dans
// l'ancien et le nouveau fichier. L'en-tête du fichier (diff --git, index, ---, +++) est laissé de côté.
function rvParse(text) {
  const rows = []; let o = 0, n = 0, inHunk = false;
  for (const l of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { o = Number(h[1]); n = Number(h[2]); inHunk = true; rows.push({ t: 'h', o: null, n: null, s: l }); continue; }
    if (!inHunk) continue;
    if (l[0] === '+') rows.push({ t: 'a', o: null, n: n++, s: l.slice(1) });
    else if (l[0] === '-') rows.push({ t: 'd', o: o++, n: null, s: l.slice(1) });
    else if (l[0] === ' ') rows.push({ t: 'c', o: o++, n: n++, s: l.slice(1) });
    else if (l[0] === '\\') rows.push({ t: 'm', o: null, n: null, s: l.slice(2) });
  }
  return rows;
}
// rvPick est PURE (testée aussi) : le fichier à ouvrir d'une liste — celui déjà ouvert s'il y est encore, sinon le
// premier qui se lit (ni secrets ni binaire), sinon le premier ; null pour une liste vide.
function rvPick(files, current) {
  const fs = files || [];
  const f = fs.find(x => x.path === current) || fs.find(x => !x.secret && !x.binary) || fs[0];
  return f ? f.path : null;
}
// rvAnchor est PURE (testée) : ce qu'un commentaire garde des lignes i à j du diff — la première (type, numéros),
// les numéros de la dernière, et le texte de chacune précédé de son signe. Coupé au bloc suivant : un commentaire ne
// chevauche pas deux blocs. null si aucune ligne de code n'est prise.
function rvAnchor(rows, i, j) {
  const a = Math.min(i, j), b = Math.max(i, j), part = [];
  for (let k = a; k <= b && k < rows.length; k++) { const r = rows[k]; if (r.t === 'h') { if (part.length) break; continue; } if (r.t !== 'm') part.push(r); }
  if (!part.length) return null;
  const f = part[0], l = part[part.length - 1];
  return { t: f.t, o: f.o, n: f.n, eo: l.o, en: l.n, code: part.map(r => (r.t === 'a' ? '+' : r.t === 'd' ? '-' : ' ') + r.s) };
}
// rvLocate est PURE (testée) : où sont, dans le diff relu, les lignes d'un commentaire — { from, to } (rangs), ou null
// si la première ligne n'est plus à ces numéros ou si le texte a changé (commentaire périmé).
function rvLocate(c, rows) {
  const sg = r => (r.t === 'a' ? '+' : r.t === 'd' ? '-' : ' ') + r.s, code = c.code || [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (r.t !== c.t || r.o !== c.o || r.n !== c.n) continue;
    let k = 0, j = i;
    for (; k < code.length && j < rows.length; j++) { const x = rows[j]; if (x.t === 'h') break; if (x.t === 'm') continue; if (sg(x) !== code[k]) break; k++; }
    if (code.length && k === code.length) return { from: i, to: j - 1 };
  }
  return null;
}
// rvLines est PURE (testée) : les lignes d'un commentaire en clair — numéros du nouveau fichier ; « −7 » : la ligne 7
// de l'ancien fichier, supprimée.
function rvLines(c) {
  const p = (n, o) => n !== null && n !== undefined ? String(n) : '−' + o, a = p(c.n, c.o), b = p(c.en, c.eo);
  return a === b ? a : a + ' → ' + b;
}
// rvMarkdown est PURE (testée) : le fichier de relecture envoyé à la session. meta : { dir, branch, base, from, head,
// prefix } ; W : les libellés dans la langue de la page. Par périmètre, puis par fichier, puis dans l'ordre des lignes.
function rvMarkdown(meta, notes, W) {
  const out = ['# ' + W.title + ' — ' + (meta.branch || meta.dir), '', W.folder + ' : `' + meta.dir + '`'];
  if (meta.prefix) out.push('', meta.prefix);
  out.push('', W.legend);
  for (const scope of ['branch', 'uncommitted', 'commits', 'last-turn']) {
    const ns = notes.filter(c => c.scope === scope); if (!ns.length) continue;
    out.push('', '## ' + W[scope] + (scope === 'branch' && meta.base ? ' (' + meta.base + ' ' + String(meta.from || '').slice(0, 7) + ' → ' + (meta.head || '') + ')' : ''));
    for (const file of [...new Set(ns.map(c => c.file))].sort()) {
      out.push('', '### `' + file + '`');
      const line = c => (c.n !== null && c.n !== undefined ? c.n : c.o) || 0;
      for (const c of ns.filter(x => x.file === file).sort((x, y) => line(x) - line(y))) {
        const fence = '`'.repeat(Math.max(3, ...(c.code || []).map(l => ((l.match(/`+/g) || []).reduce((m, r) => Math.max(m, r.length), 0)) + 1)));
        out.push('', '**' + W.lines + ' ' + rvLines(c) + '**' + (c.ctx ? ' (' + c.ctx + ')' : '') + (c.stale ? ' — ' + W.stale : ''), '', fence + 'diff', ...(c.code || []), fence, '', String(c.text || '').trim());
      }
    }
  }
  return out.join('\n') + '\n';
}
const RV_WORDS = () => ({ title: T('Relecture', 'Review'), folder: T('Dossier', 'Folder'), branch: T('Périmètre : branche', 'Scope: branch'), uncommitted: T('Périmètre : non commité', 'Scope: uncommitted'),
  commits: T('Périmètre : commits', 'Scope: commits'), 'last-turn': T('Périmètre : dernier tour (les numéros de ligne sont ceux du moment de chaque modification)', 'Scope: last turn (line numbers are those at the time of each edit)'),
  lines: T('Lignes', 'Lines'), stale: T('périmé : ces lignes ont changé depuis le commentaire', 'stale: these lines changed since the comment'),
  legend: T('Chaque commentaire porte sur les lignes citées (numéros du nouveau fichier ; « −7 » : ligne 7 de l’ancien fichier, supprimée). « + » ligne ajoutée, « - » ligne retirée.',
            'Each comment is about the quoted lines (numbers of the new file; "−7": line 7 of the old file, deleted). "+" added line, "-" removed line.') });
const rvStoreKey = dir => 'sd.rv.' + String(dir || '').replace(/\//g, '\\').toLowerCase() + (rvPr ? '#pr' + rvPr : '');
function rvLoadNotes() { try { const a = JSON.parse(localStorage.getItem(rvStoreKey(rvDir)) || '[]'); rvNotes = Array.isArray(a) ? a.filter(c => c && c.file && Array.isArray(c.code)) : []; } catch { rvNotes = []; } }
function rvSaveNotes() { try { if (rvNotes.length) localStorage.setItem(rvStoreKey(rvDir), JSON.stringify(rvNotes)); else localStorage.removeItem(rvStoreKey(rvDir)); } catch {} }
const RV_STATUS = () => ({ A: T('ajouté', 'added'), M: T('modifié', 'modified'), D: T('supprimé', 'deleted'), R: T('renommé', 'renamed'), C: T('copié', 'copied'), T: T('type changé', 'type changed'), U: T('conflit', 'conflict'), '?': T('nouveau, non suivi', 'new, untracked') });
const rvSameDir = (a, b) => String(a || '').replace(/\//g, '\\').toLowerCase() === String(b || '').replace(/\//g, '\\').toLowerCase();
// Sessions ouvertes de ce dossier (cibles possibles de l'envoi), puis celle qu'on retient : celle choisie, sinon
// celle d'où l'on vient si elle y travaille, sinon la première.
// La session d'où l'on vient en fait partie même si son dossier git est ailleurs : lancée dans la copie principale,
// elle travaille souvent dans un worktree qu'elle a créé à côté — c'est elle qu'on relit et à elle qu'on répond.
const rvSessions = () => allItems().filter(it => it.kind === 'open' && !it.headless && ((!rvPr && it.git && rvSameDir(it.git.top, rvDir)) || (rvFrom && rvFrom.sel === it.key)));
const rvTargetItem = () => { const l = rvSessions(); return l.find(it => it.key === rvTarget) || l.find(it => rvFrom && it.key === rvFrom.sel) || l[0] || null; };
// Session de ce dossier : celle d'où l'on vient si elle y travaille, sinon la première session ouverte du dossier.
const rvSession = () => rvTargetItem();
function openReview(dir, from, pick, pr) {
  if (!dir) { select(null); return; }
  findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; chatsMode = false; clearInterval(wtTimer);
  // La session d'origine survit au rechargement de la page (même onglet, même dossier).
  if (from && from.sel) { try { sessionStorage.setItem('sd.rv.from', JSON.stringify({ dir, sel: from.sel })); } catch {} }
  else if (!from) { try { const f = JSON.parse(sessionStorage.getItem('sd.rv.from') || 'null'); if (f && f.sel && rvSameDir(f.dir, dir)) from = { sel: f.sel }; } catch {} }
  pr = pr || null;
  if (!reviewMode || !rvSameDir(dir, rvDir) || pr !== rvPr) { rvList = null; rvFile = null; rvDiff = null; rvAll = false; rvFrom = from || null; rvSel = null; rvEdit = null; rvTarget = null; rvC1 = null; rvC2 = null; }
  selected = null; sessionStorage.removeItem('cc.sel'); reviewMode = true; rvDir = dir; rvPr = pr; setPane(true); rvLoadNotes();
  if (rvPr && rvScope !== 'branch' && rvScope !== 'commits') rvScope = 'branch';
  const sess = rvFrom && rvFrom.sel ? byKey(rvFrom.sel) : null;
  if (!sess || rvPlacesFor !== sess.key) { rvPlaces = null; rvPlacesFor = null; rvPlacesSeq++; }
  // Depuis une session : ses lieux d'abord, le diff ensuite, dans le lieu retenu (pas de premier écran vide).
  if (pick && sess && sess.kind === 'open') { rvList = null; renderList(); renderDetail(true); loadPlaces(sess, true); return; }
  renderList(); renderDetail(true); if (!rvList) loadReview();
  if (sess && sess.kind === 'open' && !rvPlaces) loadPlaces(sess, false);
}
// Relecture depuis une session (lien, touche v, palette). État git lu : son dossier git, puis ses lieux. Pas encore lu,
// ou dossier hors de tout dépôt : ses lieux d'abord — là où elle a écrit, sa pull request — et rien si elle n'en a pas.
async function openReviewFor(it) {
  const top = it.git && it.git.top;
  if (top) { openReview(top, { sel: it.key }, true); return; }
  const P = await rvFetchPlaces(it);
  let stored = null; try { stored = sessionStorage.getItem('sd.rv.place.' + it.key); } catch {}
  const pl = rvPlacePick(P, stored);
  if (!pl) { say(T('relecture : aucun lieu connu pour cette session — ni fichier écrit dans un worktree relevé, ni pull request, ni état git lu', 'review: no known place for this session — no file written in a known worktree, no pull request, no git state read')); return; }
  rvPlaces = P; rvPlacesFor = it.key;
  openReview(pl.dir, { sel: it.key }, false, pl.gone ? pl.pr : null);
}
// Sans état git lu, le dossier git supposé de la session (it.gitDir) sert de dossier de départ : le serveur ne le
// garde que s'il est un worktree relevé.
async function rvFetchPlaces(it) {
  try { const r = await fetch('/api/review/places?id=' + encodeURIComponent(it.sessionId) + '&dir=' + encodeURIComponent((it.git && it.git.top) || it.gitDir || ''), { cache:'no-store' }); return r.ok ? await r.json() : null; } catch { return null; }
}
// Lieux de la session d'origine. `pick` : ouvrir ensuite le lieu retenu (rvPlacePick) ; sinon seulement la rangée.
async function loadPlaces(it, pick) {
  const seq = ++rvPlacesSeq; const P = await rvFetchPlaces(it);
  if (seq !== rvPlacesSeq || !reviewMode || !rvFrom || rvFrom.sel !== it.key) return;
  rvPlaces = P; rvPlacesFor = it.key;
  if (!pick) { renderDetail(true); return; }
  let stored = null; try { stored = sessionStorage.getItem('sd.rv.place.' + it.key); } catch {}
  const pl = rvPlacePick(P, stored);
  if (!pl || rvPlaceHere(pl)) loadReview(); else openReview(pl.dir, { sel: it.key }, false, pl.gone ? pl.pr : null);
}
// Ce lieu est-il celui qu'on relit ? Même dossier, et même pull request s'il est sans worktree.
const rvPlaceHere = pl => rvSameDir(pl.dir, rvDir) && (pl.gone ? pl.pr : null) === rvPr;
// Un lieu choisi dans la rangée : gardé pour la session (onglet), puis relu.
function rvGoPlace(pl) {
  const sel = rvFrom && rvFrom.sel;
  if (sel) { try { sessionStorage.setItem('sd.rv.place.' + sel, pl.id); } catch {} }
  openReview(pl.dir, rvFrom, false, pl.gone ? pl.pr : null);
}
function closeReview() {
  const from = rvFrom; reviewMode = false; rvFrom = null; rvSeq++; setPane(false);
  if (from && from.sel && byKey(from.sel)) select(from.sel, true); else if (from && from.view === 'worktrees') openWorktrees(); else renderDetail(true);
}
async function loadReview() {
  const seq = ++rvSeq, dir = rvDir, scope = rvScope;
  let L;
  try { L = await (await fetch('/api/review?dir=' + encodeURIComponent(dir) + '&scope=' + scope + rvExtra(), { cache:'no-store' })).json(); }
  catch { L = { error: T('serveur injoignable', 'server unreachable') }; }
  if (seq !== rvSeq || !reviewMode) return;
  rvList = { files: [], hidden: 0, add: 0, del: 0, ...L };
  if (scope === 'commits') { rvC1 = rvList.c1 || null; rvC2 = rvList.c2 || null; }   // la plage que le serveur a retenue
  rvFile = rvPick(rvList.files, rvFile); rvDiff = null; rvAll = false; renderDetail(true);
  if (rvFile) loadReviewFile(rvFile);
}
async function loadReviewFile(path) {
  const seq = ++rvSeq; rvFile = path; rvDiff = null; rvAll = false; rvSel = null; rvEdit = null; renderDetail(true);
  let D;
  try { D = await (await fetch('/api/review/file?dir=' + encodeURIComponent(rvDir) + '&scope=' + rvScope + rvExtra() + '&file=' + encodeURIComponent(path), { cache:'no-store' })).json(); }
  catch { D = { error: T('serveur injoignable', 'server unreachable') }; }
  if (seq !== rvSeq || !reviewMode) return;
  rvDiff = { path, rows: D.error ? [] : rvParse(D.text), error: D.error || null }; renderDetail(true);
  const box = $('rvdiff'); if (box) box.scrollTop = 0;
}
// Ce que le périmètre demande en plus : la plage de commits, ou la session dont on lit le dernier tour.
function rvExtra() {
  const pr = rvPr ? '&pr=' + rvPr : '';
  if (rvScope === 'commits') return pr + (rvC1 ? '&c1=' + rvC1 : '') + (rvC2 ? '&c2=' + rvC2 : '');
  if (rvScope === 'last-turn') { const it = rvTargetItem(); return pr + '&id=' + encodeURIComponent(it ? it.sessionId : ''); }
  return pr;
}
// rvCtx est PURE (testée) : la plage de commits d'une liste, en clair (« abc1234 » ou « abc1234 → def5678 ») ; '' hors
// du périmètre « commits ». Un commentaire la garde : il ne vaut que pour cette plage.
function rvCtx(L) {
  if (!L || L.scope !== 'commits' || !L.c1 || !L.c2) return '';
  const a = String(L.c1).slice(0, 7), b = String(L.c2).slice(0, 7);
  return a === b ? a : a + ' → ' + b;
}
function rvSetRange(c1, c2) { rvC1 = c1; rvC2 = c2; rvList = null; rvFile = null; rvDiff = null; rvSel = null; rvEdit = null; renderDetail(true); loadReview(); }
function rvSetScope(s) { if (s === rvScope || (rvPr && s !== 'branch' && s !== 'commits')) return; rvScope = s; rvList = null; rvFile = null; rvDiff = null; rvSel = null; rvEdit = null; renderDetail(true); loadReview(); }
// ── commentaires ──
function rvPickLine(i, extend) {
  const r = rvDiff && rvDiff.rows[i]; if (!r || r.t === 'h' || r.t === 'm') return;
  rvEdit = null; rvSel = extend && rvSel ? { a: rvSel.a, b: i } : { a: i, b: i }; renderDetail(true);
}
function rvStartComment(id) {
  if (id) { const c = rvNotes.find(x => x.id === id); if (!c) return; rvSel = null; rvEdit = { id, text: c.text }; }
  else { if (!rvSel || !rvDiff || !rvAnchor(rvDiff.rows, rvSel.a, rvSel.b)) return; rvEdit = { id: null, text: '' }; }
  renderDetail(true); const ta = $('rvta'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
function rvSaveComment() {
  if (!rvEdit) return; const text = String(rvEdit.text || '').trim();
  if (!text) { say(T('commentaire vide', 'empty comment')); return; }
  if (rvEdit.id) { const c = rvNotes.find(x => x.id === rvEdit.id); if (c) c.text = text; }
  else { const an = rvSel && rvDiff && rvAnchor(rvDiff.rows, rvSel.a, rvSel.b); if (!an) return; const ctx = rvCtx(rvList); rvNotes.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), scope: rvScope, file: rvFile, ...(ctx ? { ctx } : {}), ...an, text }); }
  rvSaveNotes(); rvEdit = null; rvSel = null; renderDetail(true);
}
function rvDropComment(id) { rvNotes = rvNotes.filter(c => c.id !== id); rvSaveNotes(); if (rvEdit && rvEdit.id === id) rvEdit = null; renderDetail(true); }
// Échap dans la vue : d'abord quitter la saisie ou la sélection, ensuite seulement fermer.
function rvEsc() { if (rvEdit || rvSel) { rvEdit = null; rvSel = null; renderDetail(true); } else closeReview(); }
// Le fichier de relecture : tous les commentaires du dossier, les deux périmètres ; « périmé » est recalculé pour le
// fichier affiché, gardé tel qu'il était connu pour les autres.
function rvBuild() {
  const L = rvList || {}, it = rvTargetItem();
  return rvMarkdown({ dir: rvDir + (rvPr ? T(' — PR #' + rvPr + ', sans worktree sur ce poste', ' — PR #' + rvPr + ', no worktree on this machine') : ''), branch: L.branch || '', base: L.base || '', from: L.from || '', head: L.head || '' }, rvNotes, RV_WORDS());
}
async function rvCopy() {
  if (!rvNotes.length) return;
  try { await navigator.clipboard.writeText(rvBuild()); say(T(plural(rvNotes.length, 'commentaire copié', 'commentaires copiés'), plural(rvNotes.length, 'comment copied', 'comments copied'))); }
  catch { say(T('copie refusée par le navigateur', 'copy refused by the browser')); }
}
async function rvSend() {
  const it = rvTargetItem(), n = rvNotes.length;
  if (!n || rvSending) return;
  if (!canWrite) return say(T('lecture seule à distance', 'read-only remotely'));
  if (link.down) return say(T('serveur injoignable — les commentaires restent ici', 'server unreachable — the comments stay here'));
  if (!it) return say(T('aucune session ouverte dans ce dossier : copie les commentaires', 'no session open in this folder: copy the comments'));
  rvSending = true; renderDetail(true); say(T('envoi de la relecture à « ' + label(it) + ' »…', 'sending the review to "' + label(it) + '"…'));
  try {
    const md = rvBuild(), name = 'relecture-' + String((rvList && rvList.branch) || 'diff').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) + '.md';
    const up = await fetch('/api/upload', { method:'POST', headers:{ 'Content-Type': 'text/markdown', 'X-File-Name': encodeURIComponent(name) }, body: new Blob([md], { type: 'text/markdown' }) });
    const uj = await up.json().catch(() => ({}));
    if (!up.ok || !uj.path) throw new Error(uj.error || 'code ' + up.status);
    const text = T('Relecture de ton diff (' + plural(n, 'commentaire', 'commentaires') + ') : lis en entier le fichier "' + uj.path + '" et traite chaque commentaire.',
                   'Review of your diff (' + plural(n, 'comment', 'comments') + '): read the whole file "' + uj.path + '" and address each comment.');
    const r = await (await fetch(sx(it, '/api/send?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ text }) })).json();
    if (r.error) say(T('relecture non envoyée, les commentaires restent ici : ', 'review not sent, the comments stay here: ') + r.error);
    else { rvNotes = []; rvSaveNotes(); rvSel = null; rvEdit = null; say(T(plural(n, 'commentaire envoyé', 'commentaires envoyés') + ' à « ' + label(it) + ' »' + (it.status === 'busy' ? ' — mis en file, lu dès que possible' : ''), plural(n, 'comment sent', 'comments sent') + ' to "' + label(it) + '"' + (it.status === 'busy' ? ' — queued, read as soon as possible' : ''))); }
  } catch (e) { say(T('relecture non envoyée, les commentaires restent ici : ', 'review not sent, the comments stay here: ') + (e.message || T('échec de la demande', 'request failed'))); }
  rvSending = false; if (reviewMode) renderDetail(true);
}
function rvCommentBox(c, stale) {
  const b = el('div', 'rvcm' + (stale ? ' stale' : ''));
  const h = el('div', 'rvch'); h.append('💬 ' + T('lignes ', 'lines ') + rvLines(c));
  if (stale) { const t = el('span', 'tag ko', T('périmé', 'stale')); t.title = T('Ces lignes ont changé depuis le commentaire ; il part quand même, marqué périmé', 'These lines changed since the comment; it is still sent, marked stale'); h.append(t); }
  const ed = el('button', null, T('Modifier', 'Edit')); ed.type = 'button'; ed.onclick = () => rvStartComment(c.id);
  const rm = el('button', null, T('Supprimer', 'Delete')); rm.type = 'button'; rm.onclick = () => rvDropComment(c.id);
  h.append(ed, rm); b.append(h);
  if (stale) b.append(el('pre', 'rvold', (c.code || []).join('\n')));
  b.append(el('div', 'rvct', c.text)); return b;
}
function rvEditor() {
  const b = el('div', 'rvcm edit'), ta = el('textarea'); ta.id = 'rvta'; ta.rows = 3; ta.value = rvEdit.text || '';
  ta.placeholder = T('Ton commentaire sur ces lignes…  (Ctrl+Entrée enregistre, Échap annule)', 'Your comment on these lines…  (Ctrl+Enter saves, Esc cancels)');
  ta.oninput = () => { if (rvEdit) rvEdit.text = ta.value; };
  ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); rvSaveComment(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); rvEsc(); } };
  const ok = el('button', 'primary', T('Enregistrer', 'Save')); ok.type = 'button'; ok.onclick = rvSaveComment;
  const no = el('button', null, T('Annuler', 'Cancel')); no.type = 'button'; no.onclick = rvEsc;
  const bar = el('div', 'rvcb'); bar.append(ok, no); b.append(ta, bar); return b;
}
function rvMoveFile(dir) {
  const fs = (rvList && rvList.files) || []; if (!fs.length) return;
  const i = fs.findIndex(f => f.path === rvFile), j = Math.max(0, Math.min(fs.length - 1, (i < 0 ? 0 : i + dir)));
  if (fs[j].path !== rvFile) loadReviewFile(fs[j].path);
}
// Bloc suivant / précédent : celui dont l'en-tête est sous (ou au-dessus de) le haut de la zone visible ; au bout du
// fichier, on passe au fichier suivant (ou précédent).
function rvMoveHunk(dir) {
  const box = $('rvdiff'); if (!box || !rvDiff) return;
  const heads = [...box.querySelectorAll('.rvl.h')], top = box.getBoundingClientRect().top;
  const next = dir > 0 ? heads.find(h => h.getBoundingClientRect().top > top + 8) : heads.filter(h => h.getBoundingClientRect().top < top - 8).pop();
  if (next && (dir < 0 || box.scrollTop + box.clientHeight < box.scrollHeight - 2)) box.scrollTop += next.getBoundingClientRect().top - top; else rvMoveFile(dir);
}
// Touches de la vue : j / k bloc suivant / précédent, J / K fichier suivant / précédent, u branche ⇄ non commité.
function rvKey(e) {
  if (e.key === 'j' || e.key === 'k') { e.preventDefault(); rvMoveHunk(e.key === 'j' ? 1 : -1); return true; }
  if (e.key === 'J' || e.key === 'K') { e.preventDefault(); rvMoveFile(e.key === 'J' ? 1 : -1); return true; }
  if (e.key === 'u') { e.preventDefault(); rvSetScope(rvScope === 'branch' ? 'uncommitted' : 'branch'); return true; }
  if (e.key === 'c') { e.preventDefault(); if (rvSel) rvStartComment(null); else say(T('clique d’abord un numéro de ligne (Maj+clic pour une plage)', 'first click a line number (Shift+click for a range)')); return true; }
  return false;
}
function renderReview() {
  const main = $('main'), L = rvList, it = rvSession(), labels = RV_STATUS(); detailKey = '__review__';
  const keepFiles = $('rvfiles') ? $('rvfiles').scrollTop : 0, keepDiff = $('rvdiff') ? $('rvdiff').scrollTop : 0;
  main.replaceChildren();
  const head = el('div', 'rvhead');
  head.append(el('div', 'dtitle', T('Relecture — ', 'Review — ') + ((L && L.branch) || short(rvDir) || rvDir)));
  const close = el('button', null, T('✕ Fermer', '✕ Close')); close.type = 'button'; close.onclick = closeReview; head.append(close);
  main.append(head);
  const meta = el('div', 'meta rvmeta'); meta.title = rvDir;
  meta.append((rvPr ? T('PR #' + rvPr + ' · sans worktree, lue dans ', 'PR #' + rvPr + ' · no worktree, read from ') : '') + (short(rvDir) || rvDir));
  if (it) { const a = el('a', null, '→ ' + label(it)); a.href = routeUrl({ sel: it.key }); a.onclick = e => { e.preventDefault(); select(it.key, true); }; meta.append(' · ', a); const pr = prLink(it); if (pr) meta.append(' · ', pr); }
  main.append(meta);
  const places = (rvFrom && rvFrom.sel && rvPlacesFor === rvFrom.sel && rvPlaces && rvPlaces.places) || [], here = places.find(rvPlaceHere);
  if (places.length > 1) {
    const row = el('div', 'rvplaces'), W = RV_PLACE_WORDS(); row.append(el('span', 'meta', T('Lieux de la session :', 'Places of the session:')));
    for (const p of places) {
      const b = el('button', rvPlaceHere(p) ? 'on' : null, (p.gone ? 'PR #' + p.pr : short(p.dir) || p.dir) + (p.branch ? ' · ' + p.branch : '')); b.type = 'button';
      b.title = p.dir + '\n' + rvPlaceWhy(p, W); b.onclick = () => rvGoPlace(p); row.append(b);
    }
    main.append(row);
  }
  if (here && (places.length > 1 || here.pr)) main.append(el('div', 'meta', T('Ce lieu : ', 'This place: ') + rvPlaceWhy(here, RV_PLACE_WORDS())));
  // Dossier git de la session où elle n'a rien écrit, alors qu'elle a travaillé ailleurs ou que d'autres sessions le
  // partagent : la branche qu'on y lit n'est pas forcément la sienne.
  if (here && here.home && !here.files && !here.pr && (places.length > 1 || allItems().filter(x => x.kind === 'open' && x.git && rvSameDir(x.git.top, rvDir)).length > 1))
    main.append(el('div', 'meta rvwarn', T('⚠ Cette session n’a écrit aucun fichier dans ce dossier par ses outils : la branche montrée ici n’est peut-être pas la sienne.', '⚠ This session wrote no file in this folder with its tools: the branch shown here may not be its own.')));
  const tabs = el('div', 'rvtabs');
  for (const [k, txt, tip] of [['branch', T('Branche', 'Branch'), T('Ce que la branche a commité depuis la branche principale : ce que porte sa pull request', 'What the branch committed since the main branch: what its pull request carries')],
    ['uncommitted', T('Non commité', 'Uncommitted'), T('Ce qui n’est pas encore commité, fichiers nouveaux compris  ( u )', 'What is not committed yet, new files included  ( u )')],
    ['commits', T('Commits', 'Commits'), T('Un commit de la branche, ou une plage de commits qui se suivent', 'One commit of the branch, or a range of consecutive commits')],
    ['last-turn', T('Dernier tour', 'Last turn'), T('Ce que la session a écrit par ses outils depuis ton dernier message', 'What the session wrote with its tools since your last message')]]) {
    if (rvPr && k !== 'branch' && k !== 'commits') continue;                             // pull request sans worktree : ni fichier de travail ni tour
    if (k === 'last-turn' && !rvTargetItem() && rvScope !== k) continue;                // sans session dans le dossier : pas de tour à lire
    const b = el('button', rvScope === k ? 'on' : null, txt); b.type = 'button'; b.title = tip; b.onclick = () => rvSetScope(k); tabs.append(b);
  }
  const re = el('button', null, T('Actualiser', 'Refresh')); re.type = 'button'; re.onclick = () => { rvList = null; renderDetail(true); loadReview(); const s = rvFrom && rvFrom.sel ? byKey(rvFrom.sel) : null; if (s && s.kind === 'open') loadPlaces(s, false); }; tabs.append(re);
  main.append(tabs);
  if (!L) { main.append(el('div', 'meta', T('lecture du diff…', 'reading the diff…'))); return; }
  if (L.error) { main.append(el('div', 'empty', '⛔ ' + L.error)); return; }
  const sum = el('div', 'meta');
  sum.append(plural(L.files.length + (L.hidden || 0), T('fichier', 'file'), T('fichiers', 'files')) + ' · ', el('span', 'rvadd', '+' + L.add), ' ', el('span', 'rvdel', '−' + L.del));
  if (rvScope === 'last-turn' && L.turn) {
    const it = rvTargetItem();
    sum.append(T(' · depuis le message de ', ' · since the message of ') + new Date(L.turn.at).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' }) + (L.turn.prompt ? ' « ' + L.turn.prompt + ' »' : '') + (it ? ' — ' + label(it) : ''));
    if (L.turn.outside) sum.append(T(' · ' + plural(L.turn.outside, 'fichier écrit', 'fichiers écrits') + ' hors de ce dossier', ' · ' + plural(L.turn.outside, 'file written', 'files written') + ' outside this folder'));
  }
  if (rvScope === 'commits' && L.base) sum.append(T(' · branche depuis ', ' · branch since ') + L.base.replace('origin/', ''));
  const away = (rvScope === 'last-turn' && L.turn && L.turn.elsewhere) || [];
  if (rvScope === 'branch' && L.base) sum.append(T(' · depuis ', ' · since ') + L.base.replace('origin/', '') + ' (' + String(L.from || '').slice(0, 7) + ') → ' + (L.head || ''));
  if (L.hidden) sum.append(T(' · ' + L.hidden + ' fichiers non listés (500 au plus)', ' · ' + L.hidden + ' files not listed (500 max)'));
  main.append(sum);
  if (rvNotes.length) {
    const bar = el('div', 'rvbar'), targets = rvSessions(), it = rvTargetItem();
    bar.append(el('b', null, '💬 ' + plural(rvNotes.length, T('commentaire', 'comment'), T('commentaires', 'comments'))));
    if (targets.length > 1) { const sel = el('select'); for (const t of targets) { const o = el('option', null, label(t)); o.value = t.key; o.selected = it && t.key === it.key; sel.append(o); } sel.onchange = () => { rvTarget = sel.value; }; sel.title = T('Session qui recevra la relecture', 'Session that will receive the review'); bar.append(sel); }
    const send = el('button', 'primary', rvSending ? T('Envoi…', 'Sending…') : it ? T('Envoyer à « ' + label(it) + ' »', 'Send to "' + label(it) + '"') : T('Envoyer', 'Send')); send.type = 'button'; send.disabled = rvSending || !it || !canWrite;
    send.title = it ? T('Écrit les commentaires dans un fichier joint, puis dit à la session de le lire. Refusé si son invite n’est pas vide ou si un dialogue est ouvert : les commentaires restent ici.', 'Writes the comments to an attached file, then tells the session to read it. Refused if its prompt is not empty or a dialog is open: the comments stay here.')
      : T('Aucune session ouverte dans ce dossier : copie les commentaires', 'No session open in this folder: copy the comments');
    send.onclick = rvSend;
    const cp = el('button', null, T('Copier', 'Copy')); cp.type = 'button'; cp.title = T('Copie le fichier de relecture dans le presse-papiers', 'Copies the review file to the clipboard'); cp.onclick = rvCopy;
    const clr = el('button', 'danger', T('Tout effacer', 'Clear all')); clr.type = 'button';
    clr.onclick = async () => { if (await ask(T('Effacer ' + plural(rvNotes.length, 'commentaire non envoyé', 'commentaires non envoyés') + ' ?', 'Clear ' + plural(rvNotes.length, 'unsent comment', 'unsent comments') + '?'), T('Effacer', 'Clear'), true)) { rvNotes = []; rvSaveNotes(); rvEdit = null; renderDetail(true); } };
    bar.append(send, cp, clr); main.append(bar);
  }
  if (away.length && places.length <= 1) {
    const w = el('div', 'meta rvwarn rvaway'); w.append(T('Ce tour a écrit dans ', 'This turn wrote in '));
    away.forEach((e, i) => { const a = el('a', null, (short(e.dir) || e.dir) + ' (' + plural(e.files, T('fichier', 'file'), T('fichiers', 'files')) + ')'); a.href = routeUrl({ view: 'review', dir: e.dir }); a.title = e.dir; a.onclick = ev => { ev.preventDefault(); openReview(e.dir, rvFrom); }; if (i) w.append(', '); w.append(a); });
    w.append(T(' — clique pour relire là.', ' — click to review there.')); main.append(w);
  }
  if (rvScope === 'last-turn') main.append(el('div', 'meta rvwarn', T('⚠ Seulement ce que Claude a écrit par ses outils (Edit, Write) : un fichier modifié par une commande shell n’y figure pas. Les modifications d’un même fichier se suivent dans l’ordre où elles ont été faites, avec les numéros de ligne du moment. « Actualiser » relit le tour.',
    '⚠ Only what Claude wrote with its tools (Edit, Write): a file changed by a shell command is not here. The edits of one file follow each other in the order they were made, with the line numbers of that moment. "Refresh" reads the turn again.')));
  if (rvScope === 'commits' && (L.commits || []).length) {
    const cs = L.commits, pick = el('div', 'rvpick'), when = c => new Date(c.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
    const sel = cur => { const x = el('select'); for (const c of cs) { const o = el('option', null, c.sha.slice(0, 7) + ' · ' + when(c) + ' · ' + (c.subject.length > 70 ? c.subject.slice(0, 69) + '…' : c.subject)); o.value = c.sha; o.selected = c.sha === cur; x.append(o); } return x; };
    const a = sel(L.c1), b = sel(L.c2);
    a.title = T('Premier commit de la plage (le plus ancien)', 'First commit of the range (the oldest)'); b.title = T('Dernier commit de la plage (le plus récent)', 'Last commit of the range (the newest)');
    a.onchange = () => rvSetRange(a.value, L.c2); b.onchange = () => rvSetRange(L.c1, b.value);
    const one = el('button', null, T('Un seul commit', 'One commit only')); one.type = 'button'; one.hidden = L.c1 === L.c2; one.onclick = () => rvSetRange(L.c2, L.c2);
    pick.append(T('du ', 'from '), a, T(' au ', ' to '), b, one);
    if (cs.length >= 200) pick.append(el('span', 'meta', T(' 200 commits les plus récents', ' 200 most recent commits')));
    main.append(pick);
  }
  if (!L.files.length) { main.append(el('div', 'empty', rvScope === 'branch' ? T('rien de commité sur cette branche depuis la branche principale', 'nothing committed on this branch since the main branch')
    : rvScope === 'commits' ? ((L.commits || []).length ? T('ce commit ne change aucun fichier', 'this commit changes no file') : T('aucun commit sur cette branche depuis la branche principale', 'no commit on this branch since the main branch'))
    : rvScope === 'last-turn' ? T('aucune écriture par les outils depuis le dernier message', 'nothing written by the tools since the last message') : T('rien à commiter', 'nothing to commit'))); return; }
  const body = el('div', 'rvbody'), files = el('div', 'rvfiles'); files.id = 'rvfiles';
  for (const f of L.files) {
    const r = el('button', 'rvf' + (f.path === rvFile ? ' on' : '')); r.type = 'button'; r.title = (f.old ? f.old + ' → ' : '') + f.path + ' — ' + (labels[f.status] || f.status);
    const i = f.path.lastIndexOf('/'), name = el('span', 'rvn'); if (i >= 0) name.append(el('span', 'rvp', f.path.slice(0, i + 1))); name.append(f.path.slice(i + 1));
    const st = el('span', 'rvs s' + (f.status === '?' ? 'N' : f.status), f.status), nb = el('span', 'rvc');
    if (f.secret) nb.append('🔒'); else if (f.binary) nb.append(T('binaire', 'binary')); else if (f.add !== null) nb.append(el('span', 'rvadd', '+' + f.add), ' ', el('span', 'rvdel', '−' + f.del));
    const nc = rvNotes.filter(c => c.scope === rvScope && c.file === f.path && (c.ctx || '') === rvCtx(L)).length; if (nc) nb.prepend(el('span', 'rvnc', '💬' + nc), ' ');
    r.append(st, name, nb); r.onclick = () => loadReviewFile(f.path); files.append(r);
  }
  const diff = el('div', 'rvdiff'); diff.id = 'rvdiff';
  const cur = L.files.find(f => f.path === rvFile);
  if (cur) { const h = el('div', 'rvfh'); h.append((cur.old ? cur.old + ' → ' : '') + cur.path, el('span', 'tag', labels[cur.status] || cur.status)); diff.append(h); }
  if (!rvDiff) diff.append(el('div', 'meta', T('lecture…', 'reading…')));
  else if (rvDiff.error) diff.append(el('div', 'empty', '⛔ ' + rvDiff.error));
  else if (!rvDiff.rows.length) diff.append(el('div', 'empty', T('aucune ligne changée (droits du fichier ou renommage seul)', 'no changed line (file mode or rename only)')));
  else {
    const rows = rvAll ? rvDiff.rows : rvDiff.rows.slice(0, RV_MAX_ROWS), code = el('div', 'rvcode');
    // Commentaires de ce fichier : placés sous leur dernière ligne, ou en tête s'ils sont périmés.
    const mine = rvNotes.filter(c => c.scope === rvScope && c.file === rvFile && (c.ctx || '') === rvCtx(L)), after = new Map(); let dirty = false;
    for (const c of mine) { const at = rvLocate(c, rvDiff.rows), stale = !at; if (!!c.stale !== stale) { c.stale = stale; dirty = true; } if (at) (after.get(at.to) || after.set(at.to, []).get(at.to)).push(c); }
    if (dirty) rvSaveNotes();
    for (const c of mine.filter(x => x.stale)) diff.append(rvEdit && rvEdit.id === c.id ? rvEditor() : rvCommentBox(c, true));
    const an = rvSel && rvAnchor(rvDiff.rows, rvSel.a, rvSel.b); let lo = -1, hi = -1;
    if (an) { let k = 0; for (let i = Math.min(rvSel.a, rvSel.b); i < rvDiff.rows.length && k < an.code.length; i++) { const t = rvDiff.rows[i].t; if (t === 'h' || t === 'm') continue; if (lo < 0) lo = i; hi = i; k++; } }
    rows.forEach((x, i) => {
      const d = el('div', 'rvl ' + x.t + (an && i >= lo && i <= hi && x.t !== 'h' ? ' sel' : ''));
      if (x.t === 'h' || x.t === 'm') d.append(el('span', 'rvt', x.t === 'm' ? '\\ ' + x.s : x.s));
      else {
        const no1 = el('span', 'rvno', x.o === null ? '' : x.o), no2 = el('span', 'rvno', x.n === null ? '' : x.n);
        for (const g of [no1, no2]) { g.title = T('Clic : sélectionner la ligne pour la commenter · Maj+clic : étendre', 'Click: select the line to comment on it · Shift+click: extend'); g.onclick = e => { e.preventDefault(); rvPickLine(i, e.shiftKey); }; }
        d.append(no1, no2, el('span', 'rvsg', x.t === 'a' ? '+' : x.t === 'd' ? '-' : ' '), el('span', 'rvt', x.s));
      }
      code.append(d);
      for (const c of after.get(i) || []) code.append(rvEdit && rvEdit.id === c.id ? rvEditor() : rvCommentBox(c, false));
      if (an && i === hi) {
        if (rvEdit && !rvEdit.id) code.append(rvEditor());
        else { const b = el('button', 'rvadd-c', T('💬 Commenter ' + (an.code.length > 1 ? 'ces ' + an.code.length + ' lignes' : 'cette ligne') + '  ( c )', '💬 Comment on ' + (an.code.length > 1 ? 'these ' + an.code.length + ' lines' : 'this line') + '  ( c )')); b.type = 'button'; b.onclick = () => rvStartComment(null); const w = el('div', 'rvcm pick'); w.append(b); code.append(w); }
      }
    });
    diff.append(code);
    if (rows.length < rvDiff.rows.length) { const b = el('button', null, T('Afficher les ' + (rvDiff.rows.length - rows.length) + ' lignes suivantes', 'Show the next ' + (rvDiff.rows.length - rows.length) + ' lines')); b.type = 'button'; b.onclick = () => { rvAll = true; renderDetail(true); }; diff.append(b); }
  }
  body.append(files, diff); main.append(body);
  main.append(el('div', 'meta rvkeys', T('j / k bloc suivant / précédent · J / K fichier · u branche ⇄ non commité · clic sur un numéro de ligne puis c : commenter · Échap ferme', 'j / k next / previous change · J / K file · u branch ⇄ uncommitted · click a line number then c: comment · Esc closes')));
  $('rvfiles').scrollTop = keepFiles; $('rvdiff').scrollTop = keepDiff;
  const ta = $('rvta'); if (ta && document.activeElement !== ta) ta.focus({ preventScroll: true });
}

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
function automationOrders(a) {
  if (!canWrite || !a.orders || !a.orders.length) return null;
  const box = el('div', 'actions');
  for (const o of a.orders) {
    const b = el('button', null, '▶ ' + o.label);
    b.title = T('Lancer maintenant : ', 'Run now: ') + o.label + (a.week && a.week.costAvg != null ? T(' — coût moyen d’une passe sur 7 jours : ', ' — average cost of a pass over 7 days: ') + money(a.week.costAvg) : '');
    b.onclick = e => { e.stopPropagation(); runAutomationOrder(a, o); };
    box.append(b);
  }
  return box;
}
async function runAutomationOrder(a, o) {
  if (!canWrite) return;
  if (o.confirm && !await ask(o.confirm, o.label)) return;
  say((a.icon ? a.icon + ' ' : '') + a.label + T(' : ', ': ') + o.label + '…');
  try {
    const r = await fetch('/api/automations/order', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: a.id, order: o.id }) });
    const j = await r.json().catch(() => ({}));
    say(j.error ? T('refusé : ', 'refused: ') + j.error : j.done ? a.label + T(' : terminé', ': done') + (j.output ? ' — ' + j.output : '') : a.label + T(' : passe lancée — elle apparaît dans son groupe dès que sa session démarre', ': pass started — it shows up in its group as soon as its session starts'));
  } catch { say(T('échec de la demande', 'request failed')); }
  setTimeout(loadAutomations, 3000); setTimeout(loadAutomations, 15000);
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
  try { const r = await fetch(passFileUrl(it, name), { cache:'no-store' }); passFileText = r.ok ? await r.text() : T('(illisible : ' + r.status + ')', '(unreadable: ' + r.status + ')'); } catch { passFileText = T('(illisible)', '(unreadable)'); }
  if (passFile === key) renderDetail(true);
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
    if (p && p.files && p.files.length && a.files) {
      body.append(el('h2', null, T('Fichiers de la passe', 'Pass files')));
      const fl = el('div', 'lf');
      for (const f of p.files) { const b = el('button', 'quick' + (passFile === it.key + '/' + f ? ' on' : ''), f); b.onclick = () => openPassFile(it, f); fl.append(b); }
      body.append(fl);
      if (passFile && passFile.startsWith(it.key + '/')) {
        const name = passFile.slice(it.key.length + 1);
        if (name.endsWith('.png')) { const img = el('img', 'lview'); img.src = passFileUrl(it, name); body.append(img); }
        else if (name.endsWith('.html') && passFileText !== '…') body.append(noteFrame(passFileText || ''));
        else body.append(el('pre', 'lview', passFileText));
      }
    }
    if (it.sessionId) { body.append(el('h2', null, T('Conversation complète', 'Full conversation')), convPane()); applyConvView(it); }
    else body.append(el('div', 'empty', it.running ? T('Session de la passe pas encore repérée.', 'Session of the pass not found yet.') : T('Passe sans session Claude : pas de conversation (voir son résumé et ses fichiers).', 'Pass without a Claude session: no conversation (see its summary and files).')));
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
// Pastille « à toi » (runTodo) en tête de la 2e ligne d'une demande : l'ellipse de la liste ne la mange pas.
function todoPill(sub, it) {
  const p = it.todo || it.carried;
  if (p) sub.prepend(el('span', 'todo ' + p.kind, p.text));
  else if (it.owed) {   // inactive déjà vue, mais son dernier message attend toujours ta réponse (owedIdle)
    const x = el('span', 'todo owed', T('👉 réponse attendue', '👉 reply awaited'));
    x.title = T('Tu as déjà vu cette session, mais son dernier message te demande encore quelque chose.', 'You have already seen this session, but its last message still asks something of you.');
    sub.prepend(x);
  }
  return sub;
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
  if (/fail|abandon|error|erreur|refus|denied|timeout|crash/i.test(o)) return { icon:'❌', text:T('échec', 'failed') + ' (' + o + ')', look:'waiting' };
  const V = { ok:['✅', 'OK', 'done'], ko:['❌', T('KO', 'failed'), 'waiting'], faux:['❌', T('faux', 'wrong'), 'waiting'], partiel:['◐', T('partiel', 'partial'), 'ask'],
    inconclusive:['❔', T('non concluant', 'inconclusive'), 'ask'], 'a-reprendre':['🔁', T('à reprendre', 'needs rework'), 'ask'] };
  if (V[v]) return { icon:V[v][0], text:V[v][1], look:V[v][2] };
  if (!v && /^(posted|ready|pr-open|merged|ok|success|done|in-production)$/i.test(o)) return { icon:'✅', text:T('terminé', 'done'), look:'done' };
  // Run `go` : l'étape scriptée qui transmet le feu vert — ni verdict ni code, le fait qu'il existe EST le résultat.
  if (!o && !v && run.phase === 'go') return { icon:'▶', text:T('feu vert donné', 'go-ahead given'), look:'done', named:true };
  return { icon:'•', text:[o, v].filter(Boolean).join(' · ') || '—', look:null };
}
const dur = m => m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
const hhmm = t => new Date(t).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' });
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
  for (const n of want) { try { aux[n.replace('.json', '')] = JSON.parse(await (await fetch('/api/launcher/file?path=' + encodeURIComponent(r.dir + '\\' + n), { cache:'no-store' })).text()); } catch {} }
  aux.busy = false; aux.at = Date.now();
  if (!detailKey || !detailKey.endsWith('|' + r.dir)) return;
  // Relecture du journal : la carte seule est remplacée — reconstruire le corps effacerait une consigne en cours de frappe.
  const old = c && $('rcard'), res = old && runResult(aux.report, aux.verdict, aux.steps, Date.now());
  if (old && res) old.replaceWith(resultCard(res)); else renderDetail(true);
}
// Note HTML du lanceur rendue (le serveur la sert en text/plain, exprès) : iframe SANS scripts — allow-same-origin
// seulement pour lire sa hauteur (1 200 px au plus) ; les liens s'ouvrent dans un nouvel onglet.
function noteFrame(html) {
  const f = el('iframe', 'lnote');
  f.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'); f.setAttribute('referrerpolicy', 'no-referrer');
  f.srcdoc = '<base target="_blank"><style>body{font:14px/1.5 system-ui,sans-serif;margin:12px 16px;color:#1f1e1c}</style>' + html;
  f.onload = () => { try { f.style.height = Math.min(1200, f.contentDocument.documentElement.scrollHeight + 8) + 'px'; } catch {} };
  return f;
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
  if (!name.endsWith('.png')) { try { runFileText = await (await fetch('/api/launcher/file?path=' + encodeURIComponent(it.run.dir + '\\' + name), { cache:'no-store' })).text(); } catch { runFileText = T('(illisible)', '(unreadable)'); } if (runFile === key) renderDetail(true); }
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
// g = { todo, cards, carried, running, phase, dropped, ball, closed, pr } → { look, who, text }.
function guideOf(g) {
  const pr = g.pr ? ' #' + g.pr : '';
  if (g.closed) return { look:'idle', who:T('🏁 Demande close', '🏁 Request closed'), text:T('Plus rien à faire ici.', 'Nothing left to do here.') };
  if (g.running) return { look:'busy', who:T('🤖 Le lanceur travaille', '🤖 The launcher is working'),
    text:T('Run « ' + g.phase + ' » en cours : rien à faire pour l’instant, les gestes reviennent quand il a fini.', '"' + g.phase + '" run in progress: nothing to do for now, the orders come back when it is over.') };
  // Réponse donnée à une carte, qu'aucun run n'a encore suivie (`decided` : { state, effect, when, text }, posé par la
  // page quand elle tient lieu de « à toi ») : le lanceur va la lire ; une heure après, elle est restée lettre morte —
  // on rappelle ce qui a été décidé et le geste qui reste, au lieu de redemander de décider.
  if (g.decided && g.decided.state === 'pending') return { look:'busy', who:T('⏳ Réponse donnée — chez le lanceur', '⏳ Answer given — with the launcher'),
    text:T('Il lit ta réponse à sa prochaine passe et reprend la demande : rien à refaire d’ici là.', 'It reads your answer on its next pass and takes the request up again: nothing to redo until then.') };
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
      refused: T('La livraison de la PR' + pr + ' a été refusée : les gestes proposés sont ceux qui lèvent ce refus.', 'The delivery of PR' + pr + ' was refused: the orders offered are the ones that clear this refusal.'),
      scope: T('Un cadrage a été ouvert pour ce sujet : rien ne sera développé avant lui, et personne ne le mène à ta place. Le numéro ci-dessus est celui de la demande de cadrage : aucune session ne la porte encore. « Démarrer une session de cadrage » en prépare une neuve sur cette demande. Le feu vert reste possible si tu décides de t’en passer ; cette demande-ci se clôt avec le chantier.',
        'A scoping was opened for this subject: nothing will be developed before it, and nobody runs it for you. The number above is that of the scoping request: no session carries it yet. "Start a scoping session" prepares a fresh one on that request. The go-ahead stays possible if you decide to do without it; this request closes with the work.'),
      close: T('Le diagnostic conclut qu’il n’y a rien à corriger : clos la demande, ton mot prévient le demandeur.', 'The diagnosis concludes there is nothing to fix: close the request, your note tells the requester.'),
      manual: T('Un geste est à faire à la main (réglage, donnée…), pas un correctif de code. S’il revient à quelqu’un d’autre, « Confier le geste à quelqu’un » ouvre une session qui lui prépare le message. Une fois fait, « Geste fait — clore la demande » la clôt et ton mot prévient le demandeur.', 'A manual action is needed (setting, data…), not a code fix. If it is someone else’s to do, "Hand the action to someone" opens a session that drafts the message to them. Once done, "Action done — close the request" closes it and your note tells the requester.'),
      other: T('Décide de la suite : relancer un correctif, reprendre le sujet dans une session, ou abandonner.', 'Decide what comes next: start a fix again, take the subject over in a session, or drop it.'),
      send: T('La question' + askAbout(g.ask) + ' est rédigée dans la dernière note de la demande, rien n’est parti : envoie-la, puis pose la réponse en note sur la demande — le lanceur reprend à partir d’elle.', 'The question' + askAbout(g.ask) + ' is written in the last note of the request, nothing was sent: send it, then put the answer in a note on the request — the launcher takes over from it.'),
    }[g.todo.kind] || '';
    const next = g.modes ? chainAfter(g.todo.kind, g.modes, !!g.armed) : '';
    return { look: g.todo.kind === 'refused' ? 'waiting' : 'ask', who: T('👉 À toi — ', '👉 Your turn — ') + String(g.todo.text || '').replace(/^\S+\s+/, ''), text, ...(next ? { next } : {}) };
  }
  // Feu vert donné d'ici à l'instant (`goGiven`, goHeldFor) : la vue du serveur dit encore « à toi » quelques secondes.
  if (g.goGiven) return { look:'busy', who:T('⏳ Feu vert donné — chez le lanceur', '⏳ Go-ahead given — with the launcher'), text:T('Le correctif est en file : rien à refaire, la demande change d’étape dans quelques secondes.', 'The fix is queued: nothing to redo, the request changes stage within a few seconds.') };
  if (g.carried) return { look:'idle', who:T('↪ Reprise dans une session', '↪ Taken over in a session'), text:T('La suite se joue dans la session ouverte : c’est elle qui se signale quand elle t’attend.', 'What follows happens in the open session: it flags itself when it waits for you.') };
  if (g.dropped) return { look:'busy', who:T('⏳ Ordre déposé', '⏳ Order filed'), text:T('Le lanceur le prend à sa prochaine passe (une à deux minutes) : rien à refaire.', 'The launcher takes it on its next pass (one to two minutes): nothing to redo.') };
  if (g.ball === 'launcher') return { look:'busy', who:T('🤖 Chez le lanceur', '🤖 With the launcher'), text:T('Il a la main : rien à faire, il revient vers toi dès qu’une décision est nécessaire.', 'It has the ball: nothing to do, it comes back to you as soon as a decision is needed.') };
  if (g.ball === 'done') return { look:'done', who:T('🏁 Terminée', '🏁 Done'), text:T('Plus rien à faire ici.', 'Nothing left to do here.') };
  // Question partie par carte : on dit QUI est attendu, et que le feu vert n'est plus le geste attendu.
  if (g.ask && g.ball === 'other') return { look:'idle', who:T('⏳ Attend ' + g.ask.referent, '⏳ Waiting for ' + g.ask.referent),
    text:T('La question' + askAbout(g.ask) + ' lui est posée sur la demande : sa réponse relance le lanceur, rien n’est attendu de toi. Le feu vert reste possible ci-dessous si la décision change.', 'The question' + askAbout(g.ask) + ' was put to them on the request: their answer starts the launcher again, nothing is expected from you. The go-ahead stays available below if the decision changes.') };
  if (g.ball === 'other') return { look:'idle', who:T('⏳ En attente de quelqu’un d’autre', '⏳ Waiting for someone else'), text:T('Rien n’est attendu de toi pour l’instant.', 'Nothing is expected from you for now.') };
  return { look:'idle', who:T('Rien n’est attendu de toi', 'Nothing is expected from you'), text:T('Les gestes ci-dessous restent possibles.', 'The orders below remain available.') };
}
// « sur <sujet> », pour les phrases qui parlent d'une question posée à un collègue ; '' sans sujet. PURE.
function askAbout(ask) { return ask && ask.subject ? T(' sur « ' + ask.subject + ' »', ' about "' + ask.subject + '"') : ''; }
const TL_KINDS = ['all', 'run', 'given', 'msg'], TL_SHOWN = 14;
let tlSig = null, tlAll = false, tlFilter = (() => { try { const v = localStorage.getItem('sd-tl-filter'); return TL_KINDS.includes(v) ? v : 'all'; } catch { return 'all'; } })();
const tlOpen = new Set();   // échanges dépliés (leur identifiant) : gardés d'un redessin à l'autre
const tlDay = t => new Date(t).toLocaleDateString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit' });
// Redessinée seule quand elle change (runs, réponses, échanges, run affiché, filtre) : le corps du détail n'est
// reconstruit qu'au changement de run, et un échange déplié ne se referme pas sous les yeux.
function renderTimeline(it) {
  const box = $('tl'), r = it.run; if (!box) return;
  const hd = String(r.hd), c = hdInfo[hd], h = c && c.value, ex = h && Array.isArray(h.exchanges) ? h.exchanges : [], runs = it.runs || [it];
  const given = givenRows(runData && runData.given, null, Date.now()).filter(g => g.hd === hd);
  const pend = pendingDelivery(it.runs, requestWait(it)), live = runs.some(x => x.run.running);
  const sig = JSON.stringify([r.dir, tlFilter, tlAll, [...tlOpen], pend, it.costTotal, runs.map(x => [x.run.dir, x.run.running, x.run.outcome, x.run.verdict, x.run.minutes, x.run.costUsd]),
    given.map(g => g.at), ex.length, ex.length ? ex[ex.length - 1].id : 0, live ? Math.floor(Date.now() / 60000) : 0]);
  if (sig === tlSig) return;
  tlSig = sig; box.replaceChildren();
  const now = Date.now(), byDir = new Map(runs.map(x => [x.run.dir, x]));
  const all = requestTimeline(runs.map(x => x.run), given, ex, now), count = k => all.filter(e => e.kind === k).length;
  const rows = tlFilter === 'all' ? all : requestTimeline(tlFilter === 'run' ? runs.map(x => x.run) : [], tlFilter === 'given' ? given : [], tlFilter === 'msg' ? ex : [], now);
  box.append(el('h2', null, T('Chronologie de HD-' + hd, 'Timeline of HD-' + hd) + ' (' + plural(runs.length, 'run', 'runs') + (it.costTotal != null ? ' · ' + money(it.costTotal) : '') + ')'));
  const sp = runSpan(runs, now);
  if (sp) {
    const line = el('div', 'rspan', dur(sp.totalMin) + (sp.running ? T(' jusqu’ici', ' so far') : T(' au total', ' in all')) + T(', dont ', ': ')
      + dur(sp.workMin) + T(' de travail et ', ' of work and ') + dur(sp.waitMin) + T(' d’attente', ' of waiting') + T(' — le plus récent en haut ; cliquer sur un run pour l’afficher plus bas', ' — newest first; click a run to show it further down'));
    line.title = T('Travail : la somme des durées des runs. Attente : le temps entre deux runs (feu vert, file du lanceur, déploiement).',
      'Work: the runs’ durations added up. Waiting: the time between two runs (go-ahead, launcher queue, deployment).');
    box.append(line);
  }
  const FILTER_FR = { all:T('Tout', 'All'), run:T('Runs', 'Runs'), given:T('Tes réponses', 'Your answers'), msg:T('Échanges', 'Exchanges') };
  const bar = el('div', 'lf tl-filter');
  for (const k of TL_KINDS) {
    const n = k === 'all' ? all.length : count(k); if (k !== 'all' && !n) continue;
    const b = el('button', 'quick' + (tlFilter === k ? ' on' : ''), FILTER_FR[k] + ' · ' + n);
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
      if (shown) what.append(el('span', 'tag cl', T('affiché plus bas', 'shown below')));
      row.title = (shown ? T('Run affiché plus bas', 'Run shown below') : T('Cliquer pour afficher ce run (fichiers, conversation)', 'Click to show this run (files, conversation)'))
        + (xr.running ? '' : T(' — code du lanceur : ', ' — launcher code: ') + ([xr.outcome, xr.verdict].filter(Boolean).join(' · ') || '—'));
      row.onclick = () => { if (xr.dir === headDir) runPick.delete(it.key); else runPick.set(it.key, xr.dir); runFile = null; renderDetail(true); };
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
    // Changement de run : sa note s'ouvre d'office (sauf fichier déjà choisi dans ce run).
    if (detailKey !== dk && !(runFile && runFile.startsWith(r.dir + '/'))) { const n = !r.running && runNote(r.phase, r.files); if (n) openRunFile(it, n, true); else { runFile = null; runFileText = null; } }
    detailKey = dk; main.replaceChildren();
    const head = el('div'); head.id = 'head'; const acts = el('div'); acts.id = 'dacts'; const body = el('div'); body.id = 'body'; main.append(head, body);
    if (res) body.append(resultCard(res));
    // Bloc « Piloter » dans le CORPS (reconstruit au changement de run seulement) : la consigne en cours de frappe ne
    // doit pas être effacée par le rafraîchissement de l'en-tête, toutes les 2 s.
    const ob = el('div', 'orders'); ob.id = 'orders'; body.append(ob); renderOrders(it);
    const hx = el('div'); hx.id = 'hdx'; body.append(hx); hdxSig = null;
    const tl = el('div'); tl.id = 'tl'; body.append(tl); tlSig = null; tlAll = false; renderTimeline(it);
    const hr = el('div'); hr.id = 'hdr'; body.append(hr); hdrSig = null;
    // Ce qui a été développé, quel que soit le run affiché.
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
        if (name.endsWith('.png')) { const img = el('img', 'lview'); img.src = '/api/launcher/file?path=' + encodeURIComponent(r.dir + '\\' + name); body.append(img); }
        else if (name.endsWith('.html') && runFileText !== '…') body.append(noteFrame(runFileText || ''));
        else body.append(el('pre', 'lview', runFileText));
      }
    }
    if (it.sessionId) { body.append(el('h2', null, T('Conversation complète', 'Full conversation')), convPane()); applyConvView(it); }
    else body.append(el('div', 'empty', it.scripted ? T('Étape scriptée du lanceur : aucune session Claude, donc pas de conversation (voir ses étapes ci-dessus quand elle en écrit, et ses fichiers).', 'Scripted launcher step: no Claude session, so no conversation (see its steps above when it writes some, and its files).') : T('Conversation introuvable : identifiant de session inconnu pour ce run.', 'Conversation not found: unknown session id for this run.')));
  }
  // L'étape de la demande change sans changement de run (ordre pris, livraison démarrée) : le corps n'est pas reconstruit,
  // le bloc « Piloter » doit suivre quand même — sinon « Livrer la PR » reste offert alors que la livraison tourne.
  // Jamais sous les doigts : ni ordre en cours, ni saisie ; un formulaire ouvert ne cède qu'à la livraison.
  { const vw = viewOf(it), stg = vw.stage, ob = $('orders');
    const sig = ordersSig(vw, { dropped: !!(it.wait && it.wait.dropped), minute: stg === 'delivering' ? Math.floor(Date.now() / 60000) : '', cards: cardsOn(), decided: decidedSig(it), standing: standingSig(r.hd),
      closed: closedOf(it), abandonedAt: (abandonedOf(r.hd) || {}).at, refusedAt: (abandonRefusedOf(it) || {}).at });
    if (ob && orderUi.key === it.key && orderUi.sig !== sig && !orderUi.busy && !ob.contains(document.activeElement) && (!orderUi.open || stg === 'delivering')) {
      const first = orderUi.sig === undefined; orderUi.sig = sig;
      if (!first) { if (stg === 'delivering') orderUi.open = null; renderOrders(it); }
    } }
  renderTimeline(it);
  // EN-TÊTE (redessiné toutes les 2 s) : la demande, où elle en est, et ce qui est attendu — rien du run affiché.
  const head = $('head'); head.replaceChildren(); head.className = it.look;
  // Run plus ancien choisi dans la chronologie : le « à toi », les cartes et le run en cours restent ceux de la DEMANDE.
  const vw = viewOf(it), wait = requestWait(it), withPr = it.pr ? it : (it.runs || []).find(x => x.pr) || it, req = (it.picked && byKey(it.key)) || it;
  head.append(el('div', 'dtitle', 'HD-' + r.hd + (r.title ? ' — ' + r.title : '')));
  // Demande close : la pastille le dit, au lieu de l'étape où elle s'est arrêtée (« dev abandonné » à côté de
  // « Demande close ») ; l'étape reste lisible au survol.
  const chip = el('span', 'chip'), stageLabel = STAGE_FR[vw.stage] || vw.stage || T('sans étape', 'no stage'), shut = closedOf(req);
  chip.append(el('span', 'dot'), shut ? (shut === 'dropped' && (abandonedOf(r.hd) || {}).noFix ? T('close sans correctif', 'closed without a fix') : CLOSED_FR[shut]) : stageLabel);
  if (shut) chip.title = T('Arrêtée à l’étape : ', 'Stopped at stage: ') + stageLabel;
  head.append(chip);
  { const a = prLink(withPr); if (a) head.append(' ', a); }
  { const dt = decidedTodo(req), dd = dt ? decidedState(req).all[0] : null;
    const g = guideOf({ decided: dt ? { state: dt.state, effect: dt.effect, when: decidedWhen(dd.at), text: decidedSummary(dd) } : null, todo: req.todo || null, goGiven: goHeldFor(goHeld, r.hd, headDirOf(req)), cards: (req.cards || []).length, carried: !!req.carried, running: !!req.run.running, phase: RUN_FR[req.run.phase] || req.run.phase, dropped: !!(wait && wait.dropped), ball: vw.ball, ask: vw.ask || null, closed: closedOf(req) === 'dropped', pr: withPr.pr || null, modes: runData, armed: (standingOf(r.hd) || {}).state === 'armed' });
    const box = el('div', 'guide ' + g.look); box.append(el('div', 'gw', g.who), el('div', 'gt', g.text));
    if (g.next) box.append(el('div', 'gt gn', T('Ensuite, sans toi : ', 'Then, without you: ') + g.next + '.'));
    if (wait && wait.detail && !wait.dropped) box.append(el('div', 'gs', T('Le lanceur dit : ', 'The launcher says: ') + wait.detail));
    head.append(box); }
  { const ds = closedOf(req) === 'dropped' ? null : deliveryState(vw.band, vw.stage, withPr.pr || null, pendingDelivery(it.runs, wait), vw.fixKinds); if (ds) head.append(el('div', 'dstate ' + ds.look, ds.text)); }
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
  fillDevRecap(it);
  // LE RUN AFFICHÉ (plus bas, sous la chronologie) : son état, ce qu'il a coûté, sa conversation à reprendre.
  const rh = $('runhead');
  if (rh) {
    rh.replaceChildren();
    const rc = el('span', 'chip ' + it.look); rc.append(el('span', 'dot'), (r.running ? T('travaille · depuis ' + ago(Date.now() - r.at), 'working · for ' + ago(Date.now() - r.at)) : (it.outcome || T('terminé', 'done')) + T(' · il y a ' + ago(Date.now() - it.since), ' · ' + ago(Date.now() - it.since) + ' ago')));
    rh.append(rc);
    if (it.model) rh.append(modelBadge(it.model));
    if (it.tokens) rh.append(el('span', 'tok', T('  ·  contexte ', '  ·  context ')), ctxGauge(it.tokens));
    rh.append(el('div', 'meta', [T('🤖 lanceur · ', '🤖 launcher · ') + (RUN_FR[r.phase] || r.phase), T('lancé le ', 'started ') + new Date(r.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
      r.minutes != null ? Math.round(r.minutes) + ' min' : null, r.turns ? r.turns + T(' tours', ' turns') : null, r.costUsd != null ? (Math.round(r.costUsd * 100) / 100).toLocaleString(LOCALE) + ' $' : null,
      it.pid ? 'pid ' + it.pid : null, it.sessionId].filter(Boolean).join(' · ')));
    if (r.detail) rh.append(el('div', 'meta', r.detail));
    rh.append(el('div', 'banner', runBanner(!!r.running, !!(it.sessionId || r.sessionId), vw.run === 'unsettled', !!r.cwdGone, !!it.resumed)));
    if (runRefusal && runRefusal.sid === (r.sessionId || it.sessionId) && !r.running && Date.now() - runRefusal.at < 60000) rh.append(el('pre', 'orderres ko', T('⛔ Conversation non rouverte : ', '⛔ Conversation not reopened: ') + runRefusal.text));
  }
  actionBar($('dacts'), it, actionsFor(it, actionCtx(it)));
}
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
    fetch('/api/launcher/hd?hd=' + encodeURIComponent(hd), { cache:'no-store' }).then(x => x.json()).catch(() => ({ error: T('serveur injoignable', 'server unreachable') }))
      .then(v => { hdInfo[hd] = { at: Date.now(), value: v }; renderDetail(); });
  }
  return hdInfo[hd].value;
}
const hdBlock = hd => hdBox(hd, hdWant(hd));
function hdBox(hd, h) {
  const box = el('div', 'hdreq');
  if (!h) { box.append(el('span', 'mute', T('📨 Demande HD-' + hd + ' : lecture…', '📨 Request HD-' + hd + ': loading…'))); return box; }
  if (h.error) { box.append(el('span', 'mute', T('📨 Demande HD-' + hd + ' : ', '📨 Request HD-' + hd + ': ') + h.error)); return box; }
  const line = el('div', 'hdl'); line.append(el('b', null, T('📨 Demande', '📨 Request')), ' · ' + hdParts(h).join(' · '));
  const link = (txt, url) => { const a = el('a', null, txt); a.href = url; a.target = '_blank'; a.rel = 'noopener'; return a; };
  if (ui().ticketUrl) line.append(' · ', link((ui().ticketLabel || 'Ticket') + ' ↗', ui().ticketUrl + h.hd));
  if (h.teamsUrl) line.append(' · ', link('Teams ↗', h.teamsUrl));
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
      const m = String(i.hd || '').match(/\d+/);
      if (m && m[0] === String(hd)) out.push({ ...i, sessionId });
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
    const vb = valsBlock('hd:' + hd, vals, T('Validations métier de HD-' + hd + ' (' + live + ') · une validation n’est pas un go', 'Business validations of HD-' + hd + ' (' + live + ') · a validation is not a go'),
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
let devxOpen = (() => { try { return localStorage.getItem('sd-devx-open') !== '0'; } catch { return true; } })();
let devxSig = null;
function fillDevRecap(it) {
  const box = $('devx'); if (!box) return;
  const d = devRecapOf((it.runs || [it]).map(x => x.run)), names = d ? [d.desc, d.recap].filter(Boolean) : [];
  for (const n of names) {
    const key = d.dir + '/' + n;
    if (devTexts.has(key)) continue;
    devTexts.set(key, null);
    fetch('/api/launcher/file?path=' + encodeURIComponent(d.dir + '\\' + n), { cache:'no-store' }).then(x => (x.ok ? x.text() : '')).catch(() => '')
      .then(t => { devTexts.set(key, t); renderDetail(); });
  }
  const got = n => devTexts.get(d.dir + '/' + n);
  const sig = d ? d.dir + '|' + names.map(n => n + ':' + (got(n) == null ? '…' : got(n).length)).join(',') : '';
  if (sig === devxSig) return;
  devxSig = sig; box.replaceChildren();
  if (!d) return;
  const det = el('details', 'hdx devx'); det.open = devxOpen;
  det.ontoggle = e => { if (e.target !== det) return; devxOpen = det.open; try { localStorage.setItem('sd-devx-open', devxOpen ? '1' : '0'); } catch {} };
  const when = new Date(d.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  det.append(el('summary', null, T('🛠️ Développement — ce qui a été fait', '🛠️ Development — what was done') + ' · ' + (RUN_FR[d.phase] || d.phase) + T(' du ', ' of ') + when));
  const part = n => got(n) == null ? el('div', 'mute', T('lecture…', 'loading…')) : got(n).trim() ? mdRender({ t: devDescText(n, got(n)) }) : el('div', 'mute', T('(illisible)', '(unreadable)'));
  det.append(part(d.desc));
  if (d.recap) {
    const r = el('details', 'devr');
    r.append(el('summary', null, T('Compte rendu de la session de développement', 'Report of the development session')), part(d.recap));
    det.append(r);
  }
  box.append(det);
}
// Bandeau du détail d'un run : il ne parle de conversation (ni de « Reprendre ») que si le run en a une — une étape
// scriptée (go, merge, production, doc) n'a pas de session Claude.
// Titre du groupe 🤖 : « en cours » et « aujourd'hui » ne comptent QUE les runs du lanceur ; les autres claude -p
// (étiqueteur de sessions, automates divers) sont comptés à part — sinon l'étiqueteur passait pour un run en cours.
function autoTitle(base, rows) {
  const runs = rows.filter(it => it.kind === 'run'), nAuto = rows.length - runs.length;
  const parts = runs.length ? [runs.filter(it => it.run.running).length + T(' en cours', ' running'), plural(runs.length, T('demande', 'request'), T('demandes', 'requests'))] : [];
  const mine = runs.filter(it => it.todo).length;
  if (mine) parts.unshift('👉 ' + mine + T(' à toi', ' for you'));
  if (nAuto) parts.push(nAuto + (nAuto > 1 ? T(' automates', ' automations') : T(' automate', ' automation')));
  return parts.length ? base + ' — ' + parts.join(' · ') : base;
}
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
function deliveryState(band, stage, pr, pend, kinds) {
  if (!band) return null;
  // Diagnostic sans correctif de code : ce que la note annonce (types du lanceur), en mots. Type inconnu : tu.
  const kindFr = { none:T('rien à corriger dans l’outil', 'nothing to fix in the tool'), usage:T('question d’usage', 'usage question'), external:T('cause extérieure', 'external cause'),
    config:T('configuration', 'configuration'), data:T('données', 'data'), metabase:'Metabase', flag:T('feature flag', 'feature flag') };
  const why = (kinds || []).map(k => kindFr[k]).filter(Boolean).join(', ');
  if (band.kind === 'delivering' && pend) return { look:'ordered', text:T('✅ Livraison demandée' + (pend.at ? ' à ' + hhmm(pend.at) : '') + ' — ordre pris, en attente du lanceur (prochaine passe) · PR' + (pr ? ' #' + pr : '') + ' pas encore en production',
    '✅ Delivery requested' + (pend.at ? ' at ' + hhmm(pend.at) : '') + ' — order taken, waiting for the launcher (next pass) · PR' + (pr ? ' #' + pr : '') + ' not in production yet') };
  const n = pr ? ' #' + pr : '', not = T('⏳ Pas encore en production — ', '⏳ Not in production yet — '), none = T('⛔ Rien en production — ', '⛔ Nothing in production — ');
  const text = {
    'in-production': T('🚀 En production — livrée et déployée', '🚀 In production — shipped and deployed'),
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
    'nothing-to-fix': T('✔ Aucun correctif nécessaire' + (why ? ' — ' + why : '') + ' : il ne reste qu’à clore la demande', '✔ No fix needed' + (why ? ' — ' + why : '') + ': the request only needs closing'),
    'handled': T('✔ Demande traitée hors du lanceur — plus rien n’est attendu', '✔ Request handled outside the launcher — nothing more is expected'),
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
  return [vw.stage, vw.run, vw.held, (vw.orders || []).join(','), !!vw.abandon, o.dropped, o.minute, o.cards, o.decided, o.standing, o.closed || '', o.abandonedAt || '', o.refusedAt || ''].join('|');
}
// La demande est-elle CLOSE ? Un seul point de lecture pour toute la page : la vue du serveur (`closed` : `dropped`,
// sujet abandonné ; `handled`, traitée hors du lanceur ; null) — elle en a déjà tiré les gestes, l'abandon, le « à toi »
// et la consigne. La liste des abandons ne sert plus qu'au motif et à la date, et de repli pour une vue qui ne le dit pas.
const closedOf = it => (it && it.run && ((it.run.view && it.run.view.closed) || (abandonedOf(it.run.hd) ? 'dropped' : null))) || null;
const CLOSED_FR = { dropped:T('sujet abandonné', 'subject dropped'), handled:T('traitée hors du lanceur', 'handled outside the launcher') };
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
const CARD_FR = { arbitrage:T('⚖️ Question pour toi', '⚖️ Question for you'), question:T('❓ Question pour toi', '❓ Question for you'), validation:T('✅ Validation — lancer le développement ?', '✅ Validation — start the development?'), cadrage:T('📐 Ouvrir un cadrage ?', '📐 Open a scoping?'), doc:T('📝 Mémoire de domaine', '📝 Domain memory') };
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
const cardsOn = () => !!(runData && runData.cardsToken === 'ok');
const cardsFor = hd => cardsOn() ? (runData.cards || []).filter(c => String(c.hd) === String(hd)) : [];
let cardUi = { key: null, picks: {}, others: {}, busy: false };
// Carte de validation répondue ICI : le lanceur met le correctif en file, mais le run `go` n'apparaît qu'à sa passe
// suivante. D'ici là, le run affiché (le diagnostic) reproposait « Feu vert ». On retient, par demande, le dernier run
// au moment de la réponse ; tant que c'est toujours lui, pas de go. Un nouveau run lève la retenue. PURE (testée).
const goHeld = new Map();
function goHeldFor(held, hd, headDir) { return !!headDir && held.get(String(hd)) === headDir; }
const headDirOf = it => ((it.runs || []).find(i => i.run.running) || (it.runs || [])[0] || it).run.dir;
let cardFresh = null;   // demande dont les cartes ont été relues à l'instant pour l'affichage
// Avant de proposer une carte, la relire dans le ticket : elle a pu être répondue ou remplacée depuis le dernier relevé.
async function refreshCards(it, hd) {
  if (cardFresh === hd) return;
  cardFresh = hd;
  try {
    const r = await (await fetch('/api/launcher/cards?hd=' + encodeURIComponent(hd), { cache:'no-store' })).json();
    if (!runData || !Array.isArray(r.cards)) return;
    const fresh = r.cards.map(c => ({ hd, title: r.title || null, ...c }));
    const before = JSON.stringify(cardsFor(hd).map(c => c.id)), was = decidedSig(it);
    runData.cards = (runData.cards || []).filter(c => String(c.hd) !== hd).concat(fresh);
    // Commande qui ne rend pas les cartes répondues : on garde ce que la page sait déjà (la réponse envoyée d'ici).
    if (Array.isArray(r.answered)) answeredCards.set(hd, r.answered);
    const moved = before !== JSON.stringify(fresh.map(c => c.id));
    if (moved) renderList();
    if ((moved || was !== decidedSig(it)) && orderUi.key === it.key && !orderUi.busy) renderOrders(it);
  } catch {}
}
function renderCard(box, it, card) {
  const f = cardForm(card), hd = String(it.run.hd), key = hd + ':' + f.id;
  if (cardUi.key !== key) cardUi = { key, picks: {}, others: {}, busy: false };
  const c = el('div', 'dlg qcard');
  const since = card.postedAt ? Date.parse(String(card.postedAt).replace(/Z?$/, 'Z')) : 0;
  c.append(el('div', 'tabs', f.title + (card.addressee ? ' · ' + card.addressee : '') + (since ? T(' · posée il y a ' + ago(Date.now() - since), ' · asked ' + ago(Date.now() - since) + ' ago') : '')));
  for (const q of f.questions) {
    const blk = el('div', 'qblock');
    blk.append(el('div', 'q', q.header + ' — ' + q.question));
    if (q.options.length) {
      const os = el('div', 'opts');
      for (const o of q.options) {
        const on = (cardUi.picks[q.id] || []).includes(o.id);
        const b = el('button', 'opt' + (on ? ' sel' : '')); b.type = 'button'; b.disabled = cardUi.busy;
        b.append(el('span', 'n', on ? '✔' : (q.options.indexOf(o) + 1) + '.'), el('span', null, o.label + (o.recommended ? T(' (recommandé)', ' (recommended)') : '')));
        if (o.description) b.append(el('span', 'd', o.description));
        b.onclick = () => {
          const cur = cardUi.picks[q.id] || [];
          cardUi.picks[q.id] = on ? cur.filter(v => v !== o.id) : q.multi ? cur.concat(o.id) : [o.id];
          orderUi.result = null; renderOrders(it);
        };
        os.append(b);
      }
      blk.append(os);
      if (q.multi) blk.append(el('div', 'hint', T('Plusieurs réponses possibles.', 'Several answers allowed.')));
    }
    const row = el('div', 'row'); const ta = el('textarea'); ta.rows = q.open ? 2 : 1; ta.maxLength = 2000; ta.value = cardUi.others[q.id] || ''; ta.disabled = cardUi.busy;
    ta.placeholder = q.open ? T('Ta réponse…', 'Your answer…') : q.required ? T('Consigne pour le développement (Lancer), ou motif (Ne pas faire : obligatoire, dit au demandeur)', 'Instruction for the development (Start), or reason (Do not do: required, told to the requester)') : T('Autre réponse, ou une précision (facultatif)', 'Other answer, or a detail (optional)');
    ta.oninput = () => { cardUi.others[q.id] = ta.value; };
    row.append(ta); blk.append(row);
    c.append(blk);
  }
  const a = el('div', 'row');
  const go = el('button', 'primary', T('Envoyer les réponses', 'Send the answers')); go.disabled = cardUi.busy || !canWrite;
  go.onclick = () => sendCard(it, card);
  a.append(go); c.append(a);
  c.append(el('div', 'hint', T('La réponse part dans le ticket sous ton nom, comme un clic sur la carte, et la carte se ferme : une question laissée vide reste sans réponse.', 'The answer goes into the ticket under your name, like a click on the card, and the card closes: a question left empty stays unanswered.')
    + (f.neighbours ? ' ' + T(plural(f.neighbours, 'autre carte reste ouverte', 'autres cartes restent ouvertes') + ' sous la même note.', plural(f.neighbours, 'other card stays open', 'other cards stay open') + ' under the same note.') : '')));
  box.append(c);
}
// Le message après « Envoyer les réponses » — PURE. L'orchestrateur prévenu dit ce qu'il a fait de la réponse
// (`launcher` : travail mis en file, suite signalée…) ; une commande qui ne le dit pas garde la phrase d'avant.
function cardAnsweredText(hd, missing, j) {
  const said = j && typeof j.launcher === 'string' && j.launcher.trim() ? j.launcher.trim() : '';
  return T('✅ Réponse enregistrée dans HD-' + hd, '✅ Answer saved in HD-' + hd) + (missing.length ? T(' — sans réponse : ', ' — unanswered: ') + missing.join(', ') : '') + '. '
    + (said ? said.charAt(0).toUpperCase() + said.slice(1) + (/[.!?]$/.test(said) ? '' : '.') : T('Le lanceur la lit à sa prochaine passe.', 'The launcher reads it on its next pass.'));
}
// Carte RÉPONDUE (relue dans le ticket, ou tout juste envoyée d'ici) → ce qu'on en garde à l'écran : quand, par qui, et
// pour chaque question répondue son intitulé et le choix en clair (libellé de l'option, puis la précision libre).
// PURE (testée : server/test/page-cards.test.ts).
const DECIDED_FR = { arbitrage:T('⚖️ Arbitrage rendu', '⚖️ Ruling given'), validation:T('✅ Validation répondue', '✅ Validation answered'), cadrage:T('📐 Cadrage : réponse donnée', '📐 Scoping: answer given'), doc:T('📝 Mémoire de domaine : réponse donnée', '📝 Domain memory: answer given') };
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
  return { id: f.id, title: DECIDED_FR[card.flavor] || DECIDED_FR[card.kind] || T('✔ Réponse donnée', '✔ Answer given'), at: at || 0, by: String(card.answeredBy || ''), lines };
}
// Ce qui a SUIVI une réponse donnée à `at` : le premier run de la demande parti depuis (le lanceur a repris), sinon
// l'attente — avec ce que le lanceur dit attendre (`hold` : message daté) s'il vient de le dire. Une heure sans run :
// rien n'a suivi (« pas maintenant », « ne pas faire »). `runs` : { dir, at, running, phase, outcome }. PURE (testée).
function afterDecision(at, runs, hold, now) {
  if (!at) return null;
  const next = (runs || []).filter(r => r && r.at >= at - 60000).sort((a, b) => a.at - b.at)[0];
  if (next) return { kind: next.running ? 'running' : 'done', run: next };
  if (now - at > 3600000) return { kind: 'none' };
  return { kind: 'pending', hold: hold && hold.message && now - hold.at < 180000 ? String(hold.message) : '' };
}
// Une réponse qu'AUCUN run n'a suivie → ce qu'elle laisse à faire sur la demande `hd`, ou null (un run l'a suivie :
// l'étape fait foi ; ou la réponse n'attendait rien — options d'effet `none`). `pending` : le lanceur ne l'a pas encore
// lue ; `unapplied` : une heure sans suite. `effect` : ce que les options choisies attendent de CETTE demande (`close`
// avant `go`), '' quand la carte ne le dit pas ; `line` : la ligne qui le porte. Sans cela, une demande arbitrée
// redemandait « décide de la suite » comme si rien n'avait été répondu. PURE (testée : server/test/page-cards.test.ts).
function decisionTodo(d, next, hd) {
  if (!d || !next || (next.kind !== 'pending' && next.kind !== 'none')) return null;
  const own = [];
  for (const l of d.lines || []) for (const e of l.effects || []) if (!e.hd || e.hd === String(hd)) own.push({ effect: e.effect, line: l });
  const eff = own.find(e => e.effect === 'close') || own.find(e => e.effect === 'go') || own.find(e => e.effect === 'ask') || null;
  if (!eff && own.length) return null;
  return { state: next.kind === 'pending' ? 'pending' : 'unapplied', effect: eff ? eff.effect : '', line: eff ? eff.line : null };
}
// Cette réponse sans suite remplace-t-elle le « à toi » de l'étape (`kind` : celui de la vue) ? « Suite à décider » :
// toujours — la suite EST décidée. Feu vert, clôture, geste manuel : tant que le lanceur n'a pas lu la réponse
// (`pending`), elle tient toujours — il va reprendre la demande avec elle, et « Feu vert attendu » au-dessus d'un
// arbitrage tout juste rendu faisait croire qu'il restait un clic à donner. Restée sans suite (`unapplied`) :
// seulement si la carte dit ce qu'elle attend. Étape sans « à toi » (`kind` absent : demande en production, close côté
// lanceur…) : la réponse que le lanceur n'a pas encore lue tient aussi — elle RÉACTIVE la demande, et « Terminée, plus
// rien à faire ici » au-dessus d'un arbitrage tout juste rendu disait le contraire. → 'pending' | 'unapplied' | null.
// PURE (testée, idem).
function decidedHolds(kind, dec) {
  if (!dec) return null;
  if (!kind) return dec.state === 'pending' ? 'pending' : null;
  return kind === 'other' || ((dec.effect || dec.state === 'pending') && ['go', 'manual', 'close', 'send'].includes(kind)) ? dec.state : null;
}
// Les AUTRES demandes qu'une décision cite (option qui en vise une, ou « HD-… » dans le choix ou la précision), trois
// au plus : « relancer le développement sur l'autre demande » se suit là-bas, pas ici. PURE (testée, idem).
function decisionRefs(d, hd) {
  const out = [], add = v => { const s = String(v || ''); if (s && s !== String(hd) && !out.includes(s) && out.length < 3) out.push(s); };
  for (const l of (d && d.lines) || []) {
    for (const e of l.effects || []) add(e.hd);
    for (const m of (l.picked.join(' ') + ' ' + l.other).matchAll(/\bHD-([1-9]\d{0,8})\b/g)) add(m[1]);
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
  const next = afterDecision(d[0].at, requestRuns(it), launcherHold(), Date.now());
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
  return s.all.map(d => d.id + ':' + d.at).join(',') + '|' + (n ? n.kind + (n.run ? n.run.dir : '') + (n.kind === 'pending' || n.kind === 'running' ? Math.floor(Date.now() / 60000) : '') : '')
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
  c.append(el('div', 'dh', d.title + (d.at ? ' · ' + decidedWhen(d.at) : '') + (d.by ? T(' · par ', ' · by ') + d.by : '')));
  for (const l of d.lines) { const row = el('div', 'dl'); row.append(el('b', null, l.header), ' → ' + decidedText(l)); c.append(row); }
  if (next) {
    const ph = next.run ? RUN_FR[next.run.phase] || next.run.phase : '';
    const txt = next.kind === 'running' ? T('▶ Depuis cette réponse : run « ' + ph + ' » en cours depuis ' + ago(now - next.run.at) + '.', '▶ Since this answer: "' + ph + '" run in progress for ' + ago(now - next.run.at) + '.')
      : next.kind === 'done' ? T('✔ Depuis cette réponse : run « ' + ph + ' » parti à ' + hhmm(next.run.at) + ', terminé' + (next.run.outcome ? ' (' + next.run.outcome + ')' : '') + '.', '✔ Since this answer: "' + ph + '" run started at ' + hhmm(next.run.at) + ', over' + (next.run.outcome ? ' (' + next.run.outcome + ')' : '') + '.')
      : next.kind === 'pending' ? T('⏳ Pas encore reprise par le lanceur : il relit la demande à sa prochaine passe, et le run qui en part apparaîtra ici.', '⏳ Not yet taken by the launcher: it reads the request again on its next pass, and the run it starts will show here.') + (next.hold ? T(' Il dit attendre : ', ' It says it is waiting: ') + next.hold : '')
      // La carte dit ce qu'elle attendait : on dit ce qui manque, au lieu d'un constat neutre sous un « à toi ».
      : todo && todo.effect === 'close' ? T('⚠ Aucun run n’a suivi cette réponse et la demande n’est pas close : il reste à la clore, ci-dessous.', '⚠ No run followed this answer and the request is not closed: it remains to close it, below.')
      : todo && todo.effect === 'go' ? T('⚠ Aucun run n’a suivi cette réponse : le correctif n’est pas parti, il reste à donner le feu vert ci-dessous.', '⚠ No run followed this answer: the fix did not start, the go-ahead remains to be given below.')
      : todo && todo.effect === 'ask' ? T('⚠ Aucun run n’a suivi cette réponse : la question n’a pas été préparée pour le collègue.', '⚠ No run followed this answer: the question was not prepared for the colleague.')
      : T('Aucun run n’a suivi cette réponse sur cette demande.', 'No run followed this answer on this request.');
    const n = el('div', 'dn', txt);
    if (next.run && next.run.dir !== it.run.dir && it.runs) {
      const b = el('button', 'quick', T('Voir ce run', 'See this run'));
      b.onclick = () => { const head = (it.runs.find(i => i.run.running) || it.runs[0]).run.dir; if (next.run.dir === head) runPick.delete(it.key); else runPick.set(it.key, next.run.dir); runFile = null; renderDetail(true); };
      n.append(' ', b);
    }
    c.append(n);
  }
  // La réponse renvoie à une autre demande : sa suite se lit là-bas. « Rien non plus » ne se dit qu'une fois l'heure passée.
  for (const e of elsewhere) {
    if (!e.run && !(next && next.kind === 'none')) continue;
    const ph = e.run ? RUN_FR[e.run.phase] || e.run.phase : '';
    const n = el('div', 'dn', !e.run ? T('Aucun run non plus sur HD-' + e.hd + ' depuis cette réponse.', 'No run on HD-' + e.hd + ' either since this answer.')
      : e.run.running ? T('↪ Sur HD-' + e.hd + ' depuis cette réponse : run « ' + ph + ' » en cours depuis ' + ago(now - e.run.at) + '.', '↪ On HD-' + e.hd + ' since this answer: "' + ph + '" run in progress for ' + ago(now - e.run.at) + '.')
      : T('↪ Sur HD-' + e.hd + ' depuis cette réponse : run « ' + ph + ' » parti le ' + decidedWhen(e.run.at) + '.', '↪ On HD-' + e.hd + ' since this answer: "' + ph + '" run started on ' + decidedWhen(e.run.at) + '.'));
    if (e.run) { const b = el('button', 'quick', T('Voir HD-' + e.hd, 'See HD-' + e.hd)); b.onclick = () => openRun(e.hd); n.append(' ', b); }
    c.append(n);
  }
  if (all.length > 1) {
    const more = el('details', 'dmore'); more.append(el('summary', null, T(plural(all.length - 1, 'réponse antérieure', 'réponses antérieures'), plural(all.length - 1, 'earlier answer', 'earlier answers'))));
    for (const o of all.slice(1)) more.append(el('div', 'dl', (o.at ? new Date(o.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) + ' · ' : '') + o.lines.map(l => l.header + ' → ' + decidedText(l)).join(' ; ')));
    c.append(more);
  }
  box.append(c);
}
async function sendCard(it, card) {
  if (!canWrite || cardUi.busy) return;
  const hd = String(it.run.hd), key = it.key;
  const body = cardAnswers(card, cardUi.picks, cardUi.others);
  if (body.error) { orderUi.result = { ok: false, text: '⛔ ' + body.error }; renderOrders(it); return; }
  cardUi.busy = true; orderUi.result = null; renderOrders(it);
  let res, done = false;
  try {
    const r = await fetch('/api/launcher/answer', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, card: String(card.id), answers: body.answers }) });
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
  if (done && runData) { runData.cards = (runData.cards || []).filter(c => !(String(c.hd) === hd && String(c.id) === String(card.id))); cardUi = { key: null, picks: {}, others: {}, busy: false }; renderList(); }
  say(res.text.split('\n')[0]);
  if (orderUi.key !== key) return;
  orderUi.result = res; renderOrders(it); setTimeout(loadRuns, 3000);
}
const DONE_BY_HAND = T('✔ Geste fait — clore la demande', '✔ Action done — close the request');
const ORDER_FR = { go:T('▶ Feu vert (go)', '▶ Go-ahead (go)'), merge:T('🚀 Livrer la PR', '🚀 Ship the PR'), review:T('🔎 Relire la PR', '🔎 Review the PR'), 'recette-skip':T('⏭ Sauter la recette', '⏭ Skip testing'), rework:T('🔁 Reprendre la PR', '🔁 Rework the PR'),
  abandon:T('🗑️ Abandonner le sujet', '🗑️ Drop the subject'), scope:T('📐 Démarrer une session de cadrage', '📐 Start a scoping session'), close:T('✔ Clore la demande', '✔ Close the request'),
  adopt:T('🔎 Relire les commits ajoutés, puis livrer', '🔎 Review the added commits, then ship'), retry:T('↻ Relancer la livraison', '↻ Restart the delivery'),
  resolved:T('🔎 Conflit résolu : relire, puis livrer', '🔎 Conflict resolved: review, then ship'), session:T('🧑‍💻 Reprendre en session', '🧑‍💻 Resume in a session'), delegate:T('🤝 Confier le geste à quelqu’un', '🤝 Hand the action to someone') };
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
// Note de reprise du POSTE (modules.launcher.takeoverNote, portée par /api/launcher) : ce que ce poste attend d'une session
// qui reprend une demande — où rendre compte, par quelle commande. La page n'en sait rien d'autre : elle l'ajoute au
// premier message prérempli, `{hd}` devenant le numéro de la demande. Un message qui finit par une ligne à compléter
// (« Ma consigne pour la suite : ») la garde en dernier : la note se pose juste avant. PURE (testée :
// server/test/run-takeover-page.test.ts) : formulaire prérempli, note, numéro → le formulaire, inchangé sans note.
function withTakeoverNote(p, note, hd) {
  const n = String(note || '').trim().slice(0, 2000);
  if (!p || !p.prompt || !n) return p;
  const text = n.replace(/\{hd\}/g, String(hd || '').replace(/\D/g, '')), parts = String(p.prompt).split('\n\n');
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
  return ['La livraison automatique de la PR #' + pr + ' (demande HD-' + hd + ') a été refusée par le lanceur' + (why ? ' : « ' + why.slice(0, 500) + ' »' : '') + '.',
    'Reprends-la : pars de la branche de la PR à jour dans un worktree neuf, ' + (RESUME_WHAT[kind] || 'comprends ce qui bloque') + ', rebase sur la branche principale juste avant, rejoue build et tests.',
    'Ne merge rien sans mon go : montre-moi d’abord ce que tu as changé et le résultat des contrôles.', NO_PROD].join('\n\n');
}
// Premier message de la session qui reprend un DEV EN ÉCHEC (PURE, testée : server/test/page-pure.test.ts) : ce que le lanceur a dit,
// le dossier de son run (brief, diff d'une tentative précédente), et la règle — comprendre d'abord, ne rien supprimer,
// ouvrir ni merger sans le go de l'humain.
function devResumePrompt(hd, runDir, reason) {
  const why = String(reason || '').replace(/\s+/g, ' ').trim();
  return ['Le développement automatique de la demande HD-' + hd + ' a échoué chez le lanceur' + (why ? ' : « ' + why.slice(0, 500) + ' »' : '') + '.',
    'Comprends d’abord ce qui bloque' + (runDir ? ' : lis le dossier « ' + runDir + ' » des runs du lanceur (brief, diff d’une tentative précédente s’il y en a un)' : '') + '. Si c’est le reste d’une tentative précédente (dossier de worktree ou branche non nettoyés), dis-moi ce que tu comptes supprimer avant de le faire.',
    'N’ouvre aucune PR et ne merge rien sans mon go : montre-moi d’abord ce que tu as trouvé et ce que tu proposes.', NO_PROD].join('\n\n');
}
// Premier message de la session qui prend la suite d'un DEV ABANDONNÉ (PURE, testée : server/test/page-pure.test.ts) : ce que le
// lanceur a dit, le dossier de son run, et une dernière ligne à compléter — la consigne (« c'est réglé à la main, préviens
// le demandeur »). Laissée vide, la session fait le point et propose la suite.
function devAbandonedPrompt(hd, runDir, reason, decided) {
  const why = String(reason || '').replace(/\s+/g, ' ').trim(), said = String(decided || '').replace(/\s+/g, ' ').trim();
  return ['Le développement automatique de la demande HD-' + hd + ' a été abandonné par le lanceur' + (why ? ' : « ' + why.slice(0, 500) + ' »' : '') + '.',
    'Lis d’abord la demande' + (runDir ? ' et le dossier « ' + runDir + ' » des runs du lanceur (brief, résultat du dev)' : '') + ' pour savoir où il s’est arrêté et pourquoi.',
    // Carte répondue restée sans suite : la session part de ce qui est DÉJÀ décidé, au lieu de le redemander.
    ...(said ? ['J’ai déjà répondu à la carte du lanceur (' + said.slice(0, 800) + '), et aucun run n’a suivi cette réponse : elle reste à appliquer.'] : []),
    'Hors de ma consigne, n’ouvre aucune PR, ne merge rien et n’écris à personne sans mon go.', NO_PROD,
    'Ma consigne pour la suite (si rien ne suit, dis-moi où en est la demande et propose la suite) : '].join('\n\n');
}
// Premier message de la session à qui l'on CONFIE UN GESTE MANUEL (PURE, testée : server/test/page-pure.test.ts) : le diagnostic
// conclut à un geste à la main qui revient à quelqu'un d'autre (autre équipe, prestataire). La session lit la demande,
// prépare le message à cette personne et le montre — rien ne part sans le go de l'humain. La dernière ligne est à
// compléter : à qui, et par quel canal.
function manualHandoffPrompt(hd, runDir, decided) {
  const said = String(decided || '').replace(/\s+/g, ' ').trim();
  return ['Le diagnostic de la demande HD-' + hd + ' conclut à un geste à faire à la main (réglage, donnée, cause extérieure), pas à un correctif de code — et ce geste revient à quelqu’un d’autre que moi.',
    'Lis d’abord la demande et sa note de diagnostic' + (runDir ? ', ainsi que le dossier « ' + runDir + ' » des runs du lanceur' : '') + ', pour savoir quel geste est attendu, sur quoi et pourquoi. Vérifie ce que tu peux vérifier avant de le reprendre à ton compte.',
    ...(said ? ['J’ai déjà répondu à la carte du lanceur (' + said.slice(0, 800) + ').'] : []),
    'Prépare le message à envoyer à cette personne : le constat, un exemple qu’elle peut vérifier, ce qui lui est demandé en questions numérotées, et ce que tu n’as pas pu vérifier. Montre-le-moi d’abord : n’écris à personne, ne clos rien et ne modifie rien sans mon go.', NO_PROD,
    'À qui confier le geste, et par quel canal : '].join('\n\n');
}
// Ce que dit l'en-tête du bloc de relecture (PURE, testée : server/test/page-pure.test.ts) : commits ajoutés, ou PR réécrite (rebase,
// force-push) dont il faut tout relire, ou rien à relire (la PR porte de nouveau la tête contrôlée). Refus pour conflit et
// PR inchangée : le conflit n'est pas encore résolu, une livraison échouerait pareil.
function diffHeadline(d, refusalKind) {
  if (!d || d.error) return '⛔ ' + ((d && d.error) || T('diff illisible', 'unreadable diff'));
  if (d.merged || d.state === 'closed') return T('La PR n’est plus ouverte (' + (d.merged ? 'mergée' : 'fermée') + ') : rien à livrer.', 'The PR is no longer open (' + (d.merged ? 'merged' : 'closed') + '): nothing to ship.');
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
  const key = it.key, hd = String(it.run.hd); orderUi.busy = true; renderOrders(it);
  let res;
  try {
    const r = await fetch('/api/launcher/standing', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, on }) });
    const j = await r.json().catch(() => ({}));
    res = !r.ok || j.error ? { ok: false, text: '⛔ ' + (j.error || T('consigne refusée (' + r.status + ')', 'standing order refused (' + r.status + ')')) }
      : { ok: true, text: on ? T('✅ Consigne posée : HD-' + hd + ' sera livrée seule dès que sa PR est relue ✅.', '✅ Standing order set: HD-' + hd + ' will ship by itself once its PR is reviewed ✅.') : T('✅ Consigne retirée : la livraison de HD-' + hd + ' t’attend de nouveau.', '✅ Standing order removed: the delivery of HD-' + hd + ' waits for you again.') };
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
    f.append(el('div', null, T('🤖 Livrer HD-' + hd + ' seule : sa PR partira en PRODUCTION sans autre clic (rebase, contrôles rejoués, merge, déploiement) dès que sa dernière relecture conclut ✅ — et sa recette aussi, s’il y en a une — sur le dernier état de la PR.',
      '🤖 Ship HD-' + hd + ' unattended: its PR will go to PRODUCTION with no further click (rebase, checks replayed, merge, deployment) as soon as its latest review concludes ✅ — and its testing too, if there is one — on the PR’s latest state.')));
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
// Mot proposé au demandeur quand on clôt une demande où il n'y a rien à corriger (il se corrige avant l'envoi).
const CLOSE_WORD = T('Rien à corriger côté outil : la note de diagnostic ci-dessus explique la cause. Je clos la demande ; réécris ici si le problème revient.', 'Nothing to fix in the tool: the diagnosis note above explains the cause. I am closing the request; write here again if the problem comes back.');
function renderOrders(it) {
  const box = $('orders'); if (!box) return;
  const r = it.run, hd = String(r.hd);
  if (orderUi.key !== it.key) orderUi = { key: it.key, open: null, text: '', busy: false, result: null, diff: null, arm: false };
  // Le mot proposé pour la clôture ne doit pas devenir la consigne d'un feu vert ou le mot d'un abandon.
  if (orderUi.open !== 'close' && orderUi.text === CLOSE_WORD) orderUi.text = '';
  box.replaceChildren();
  // Les gestes sont ceux de la DEMANDE, quel que soit le run affiché : un run plus ancien choisi dans la frise porte
  // donc aussi son attente et sa PR (le dernier run seul les tient) — ses formulaires en ont besoin.
  if (it.picked && !it.wait) { const h = (it.runs || []).find(x => x.wait); if (h) it = { ...it, wait: h.wait, pr: it.pr || h.pr, prUrl: it.prUrl || h.prUrl }; }
  const view = viewOf(it), wait = it.wait || null, stage = view.stage, pr = it.pr, since = wait ? wait.since : null;
  if (stage === 'delivering') {
    const mr = (it.runs || []).map(x => x.run).filter(x => x.phase === 'merge' && (!since || x.at >= since - 60000)).sort((a, b) => b.at - a.at)[0];
    const note = el('div', 'banner delivering', deliveringNote(stage, since, mr ? mr.at : null, Date.now()));
    if (mr && mr.dir !== r.dir) { const b = el('button', 'quick', T('Voir le run de livraison', 'See the delivery run')); b.onclick = () => { const head = (it.runs.find(i => i.run.running) || it.runs[0]).run.dir; if (mr.dir === head) runPick.delete(it.key); else runPick.set(it.key, mr.dir); runFile = null; renderDetail(true); }; note.append(' ', b); }
    box.append(note);
  } else if (wait && wait.dropped) {
    // Ordre déposé (relecture, recette, reprise), pas encore pris : le serveur ne propose plus ses gestes — on dit pourquoi.
    box.append(el('div', 'banner delivering', '⏳ ' + (wait.detail || T('ordre déposé, pas encore pris par le lanceur', 'order filed, not yet taken by the launcher'))
      + (since ? T(' (à ' + hhmm(since) + ')', ' (at ' + hhmm(since) + ')') : '') + (wait.taken ? '.' : T(' — il le prend à sa prochaine passe.', ' — it takes it on its next pass.'))));
  }
  renderStanding(box, it);
  renderDecided(box, it);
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
    box.append(el('h2', null, T('Piloter HD-' + hd, 'Control HD-' + hd)),
      el('div', 'banner', (gone.noFix ? T('✔ Demande close sans correctif' + (when ? ' le ' + when : '') + ' — demandeur prévenu : « ', '✔ Request closed without a fix' + (when ? ' on ' + when : '') + ' — requester told: "')
        : T('🗑️ Sujet abandonné' + (when ? ' le ' + when : '') + ' — demande close, demandeur prévenu : « ', '🗑️ Subject dropped' + (when ? ' on ' + when : '') + ' — request closed, requester told: "')) + (gone.motive || '') + T(' »', '"')));
    return;
  }
  // Abandon refusé : dit à la place de « abandon enregistré », les gestes restent (la cause se lève souvent dans le ticket).
  const refused = abandonRefusedOf(it);
  if (refused) {
    // « abandon enregistré — joué en arrière-plan » est démenti par le refus : on ne le laisse pas dessous.
    if (orderUi.result && orderUi.result.order === 'abandon' && orderUi.result.at <= refused.at + 60000) orderUi.result = null;
    box.append(el('div', 'banner refused', T('⚠ Abandon refusé à ' + hhmm(refused.at) + ' — ', '⚠ Drop refused at ' + hhmm(refused.at) + ' — ')
      + (refused.reason || T('motif inconnu', 'unknown reason')).replace(/^REFUSED:\s*/, '')
      + T('. Rien n’a été écrit dans le ticket : lève la cause dans le ticket, puis abandonne à nouveau.', '. Nothing was written to the ticket: clear the cause in the ticket, then drop it again.')));
  }
  // Cartes de questions (jeton rangé) : elles portent AUSSI la décision ✅ — l'ancien formulaire ne sert plus que sans elles.
  const cards = cardsFor(hd);
  const dec = cardsOn() || view.held ? null : decisionOf(hd);
  // Une décision en attente remplace le go nu : « Lancer » de la carte part avec ses choix et laisse la trace.
  // Réponse à une carte que le lanceur n'a pas encore lue : un go donné maintenant partirait sans elle.
  const answerPending = (decidedTodo(it.picked && byKey(it.key) || it) || {}).state === 'pending';
  const list = view.orders.filter(o => !((dec || answerPending || cards.some(c => c.kind === 'validation') || goHeldFor(goHeld, hd, headDirOf(it))) && o === 'go'));
  // Geste manuel qui revient à quelqu'un d'autre : une session prépare le message à cette personne (manualHandoffPrompt).
  if (view.conclusion === 'manual' && view.abandon && !it.carried) list.push('delegate');
  // Cadrage ouvert depuis la demande, pas encore mené en session : le geste attendu est d'ouvrir sa session.
  if (view.scoping && !it.carried && list.includes('go')) list.unshift('scope');
  if (view.abandon) list.push('abandon');
  const noToken = !!(runData && runData.cardsToken === 'absent' && (r.files || []).some(f => f.name === 'questions.json'));
  if (!list.length && !dec && !cards.length && !noToken) return;
  box.append(el('h2', null, T('Piloter HD-' + hd, 'Control HD-' + hd)));
  // Sujet repris dans une session : la suite s'y joue. On le dit avant les ordres, qui restent ceux du lanceur.
  if (it.carried) {
    const n = el('div', 'meta', T('↪ Le sujet est repris dans une session ouverte : la suite s’y joue, et c’est elle qui se signale quand elle t’attend. Les ordres ci-dessous restent ceux du lanceur' + (view.abandon && view.conclusion === 'manual' ? ' — « Geste fait — clore la demande » clôt la demande une fois le geste fait (ton mot prévient le demandeur).' : view.abandon ? ' — « Abandonner le sujet » sert aussi à clore la demande une fois le geste fait (ton mot prévient le demandeur).' : '.'),
      '↪ The subject is taken over in an open session: what follows happens there, and the session flags itself when it waits for you. The orders below remain the launcher’s' + (view.abandon && view.conclusion === 'manual' ? ' — "Action done — close the request" closes the request once the action is done (your note tells the requester).' : view.abandon ? ' — "Drop the subject" also closes the request once the action is done (your note tells the requester).' : '.')) + ' ');
    const b = el('button', 'quick', T('Voir la session', 'View the session')); b.onclick = () => select(it.carried.sid, true); n.append(b);
    box.append(n);
  }
  for (const c of cards) renderCard(box, it, c);
  if (noToken) box.append(el('div', 'meta', T('Ce run a posé des questions : pour y répondre ici, range le jeton des cartes sur ce poste. En attendant, elles se traitent dans le ticket.', 'This run asked questions: to answer them here, store the cards token on this machine. Meanwhile, they are handled in the ticket.')));
  if (dec) renderDecision(box, it, dec);
  const row = el('div', 'actions');
  // Geste à faire à la main : une fois fait, la clôture est le même ordre « abandon » (le lanceur n'en a pas d'autre),
  // mais elle se dit pour ce qu'elle est — « abandonner » ne se lisait pas comme « c'est fait ».
  const byHand = view.conclusion === 'manual';
  // Le geste que la demande attend (son « à toi ») ressort : après un refus, c'est le premier proposé.
  const req = it.picked && byKey(it.key) || it, want = req.todo;
  // Réponse restée sans suite : le geste qu'elle attendait ressort, et son texte s'y propose (mot au demandeur, consigne).
  const dt = decidedTodo(req), dd = dt && dt.state === 'unapplied' ? decidedState(req).all[0] : null;
  const fill = dd ? { abandon: dt.effect === 'close' ? decidedText(dt.line) : '', go: dt.effect === 'go' ? decidedText(dt.line) : '' } : {};
  const lead = dd && dt.effect === 'close' ? (list.includes('close') ? 'close' : 'abandon') : dd && dt.effect === 'go' ? 'go' : dd && dt.effect === 'ask' ? null
    : !want ? null : { pr:'merge', go:'go', close:'close', manual:'abandon', scope:'scope' }[want.kind] || (want.kind === 'refused' ? list[0] : null);
  for (const o of list) {
    if (o === 'verdict') {
      row.append(el('span', 'meta vlabel', T('Verdict du diagnostic :', 'Diagnosis verdict:')));   // .vlabel, .vd : sur leur propre ligne en écran étroit
      for (const v of ['ok', 'partiel', 'faux']) { const b = el('button', 'vd' + (orderUi.open === 'verdict:' + v ? ' primary' : ''), T(v, { ok:'ok', partiel:'partial', faux:'wrong' }[v])); b.disabled = orderUi.busy; b.onclick = () => { orderUi.open = orderUi.open === 'verdict:' + v ? null : 'verdict:' + v; renderOrders(it); }; row.append(b); }
      continue;
    }
    // Le diagnostic ne conclut pas à un correctif de code : le feu vert reste possible (il peut se tromper), dit comme tel.
    const label = o === 'go' && (view.conclusion === 'none' || view.conclusion === 'manual' || view.scoping) ? T('▶ Lancer quand même un correctif', '▶ Start a fix anyway')
      : o === 'resolved' ? resolvedLabel(it.wait && it.wait.refusalKind) : o === 'abandon' && byHand ? DONE_BY_HAND : ORDER_FR[o];
    const b = el('button', orderUi.open === o || (o === 'resolved' && orderUi.open === 'adopt') ? 'primary' : o === lead ? 'lead' : null, label); b.disabled = orderUi.busy;
    b.onclick = () => o === 'scope' ? openNew(null, scopingTakeover(hd, view.scoping, r.title, r.dir))
      : o === 'session' && stage === 'dev-failed' ? openNew(null, takeoverForm({ title: 'Reprendre le dev de HD-' + hd,
        prompt: devResumePrompt(hd, r.dir, (wait && wait.detail) || r.detail), tags: [{ axis: 'fonction', v: 'dev-en-echec' }] }, hd))
      : o === 'session' && stage === 'dev-abandoned' ? openNew(null, takeoverForm({ title: 'Suite du dev abandonné de HD-' + hd,
        prompt: devAbandonedPrompt(hd, r.dir, r.detail, dd ? decidedWhen(dd.at) + ' — ' + decidedSummary(dd) : ''), tags: [{ axis: 'fonction', v: 'dev-abandonne' }] }, hd))
      : o === 'delegate' ? openNew(null, takeoverForm({ title: 'Confier le geste de HD-' + hd,
        prompt: manualHandoffPrompt(hd, r.dir, dd ? decidedWhen(dd.at) + ' — ' + decidedSummary(dd) : ''), tags: [{ axis: 'fonction', v: 'geste-confie' }] }, hd))
      : o === 'session' ? openNew(null, takeoverForm({ title: 'Reprendre la livraison de HD-' + hd + (pr ? ' (PR #' + pr + ')' : ''),
        prompt: resumePrompt(hd, pr || '?', it.wait && it.wait.refusalKind, it.wait && it.wait.detail), tags: [{ axis: 'fonction', v: 'livraison-refusee' }] }, hd))
      : (o === 'adopt' || o === 'resolved') ? toggleAdopt(it)
      : o === 'close' ? (orderUi.open = orderUi.open === o ? null : o, orderUi.text = orderUi.open && !orderUi.text.trim() ? CLOSE_WORD : orderUi.text, renderOrders(it))
      : (o === 'go' || o === 'merge' || o === 'retry' || o === 'abandon') ? (orderUi.open = orderUi.open === o ? null : o, orderUi.text = orderUi.open && fill[o] && !orderUi.text.trim() ? fill[o] : orderUi.text, renderOrders(it)) : sendOrder(it, { order: o });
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
  } else if (open === 'abandon') {
    // Le mot est obligatoire : il prévient le demandeur (mention dans la note) et sert de motif à l'abandon.
    const f = el('div', 'orderform confirm');
    f.append(el('div', null, byHand ? T('✔ Clore HD-' + hd + ' : le geste est fait à la main. Le demandeur est prévenu par ton mot, les questions encore ouvertes sont fermées et la demande est close (issue « Abandonné », motif = ton mot).',
      '✔ Close HD-' + hd + ': the action is done by hand. The requester is told with your note, the questions still open are closed and the request is closed (outcome "Dropped", reason = your note).')
      : T('🗑️ Abandonner HD-' + hd + ' : le sujet n’a plus d’intérêt. Le demandeur est prévenu par ton mot, les questions encore ouvertes sont fermées et la demande est close « Abandonné ».',
      '🗑️ Drop HD-' + hd + ': the subject is no longer worth pursuing. The requester is told with your note, the questions still open are closed and the request is closed as "Dropped".')));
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
    const ok = el('button', 'primary', byHand ? T('Clore et prévenir le demandeur', 'Close and tell the requester') : T('Abandonner et prévenir le demandeur', 'Drop and tell the requester')); ok.disabled = orderUi.busy || !orderUi.text.trim();
    ta.oninput = () => { orderUi.text = ta.value; ok.disabled = orderUi.busy || !ta.value.trim(); };
    ok.onclick = () => sendOrder(it, { order: 'abandon', text: orderUi.text });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel);
    f.append(ta, a, el('div', 'hint', T('Ordre « abandon ' + hd + ' » — le mot part tel quel : le lanceur le pose en note sur la demande et mentionne le demandeur.', 'Order "abandon ' + hd + '" — the note is sent as is: the launcher posts it on the request and mentions the requester.')));
    box.append(f);
  } else if (open === 'close') {
    // Diagnostic sans rien à corriger : même clôture qu'un abandon (issue « Abandonné », demandeur prévenu), dite
    // autrement. Le mot est prérempli et se corrige : c'est lui que le demandeur lit, et le motif de la clôture.
    const f = el('div', 'orderform confirm');
    f.append(el('div', null, T('✔ Clore HD-' + hd + ' : le diagnostic conclut qu’il n’y a rien à corriger. Le demandeur est prévenu par ton mot, les questions encore ouvertes sont fermées et la demande est close (issue « Abandonné », motif = ton mot).',
      '✔ Close HD-' + hd + ': the diagnosis concludes there is nothing to fix. The requester is told with your note, the questions still open are closed and the request is closed (outcome "Dropped", reason = your note).')));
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
    f.append(el('div', null, T('🚀 Livrer ' + (pr ? 'la PR #' + pr : 'la PR du lanceur') + ' de HD-' + hd + ' : rebase sur master, contrôles rejoués (20 à 40 min), puis squash-merge — elle part en PRODUCTION.', '🚀 Ship ' + (pr ? 'PR #' + pr : 'the launcher PR') + ' of HD-' + hd + ': rebase on master, checks replayed (20 to 40 min), then squash-merge — it goes to PRODUCTION.')));
    const link = prLink(it); if (link) { const m = el('div', 'meta'); m.append(T('Relire avant : ', 'Review first: '), link); f.append(m); }
    const ok = el('button', 'primary', T('Confirmer la livraison', 'Confirm the delivery')); ok.disabled = orderUi.busy; ok.onclick = () => sendOrder(it, { order: 'merge', confirm: true });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel); f.append(a);
    box.append(f);
  }
  if (cardUi.busy) box.append(el('div', 'meta', T('Réponse en cours d’envoi…', 'Sending the answer…')));
  if (orderUi.busy) box.append(el('div', 'meta', T('Ordre en cours de transmission au lanceur…', 'Sending the order to the launcher…')));
  else if (orderUi.result) box.append(el('pre', 'orderres ' + (orderUi.result.ok ? 'ok' : 'ko'), orderUi.result.text));
}
// « J'ai relu, livrer » : le diff est relu à chaque ouverture (jamais un cache) — le sha envoyé est celui affiché.
async function toggleAdopt(it) {
  if (orderUi.open === 'adopt') { orderUi.open = null; renderOrders(it); return; }
  const key = it.key; orderUi.open = 'adopt'; orderUi.diff = { loading: true }; renderOrders(it);
  let d;
  try { const r = await fetch('/api/launcher/delivery-diff?hd=' + encodeURIComponent(String(it.run.hd))); d = await r.json().catch(() => ({ error: T('réponse illisible (' + r.status + ')', 'unreadable answer (' + r.status + ')') })); }
  catch { d = { error: T('lanceur injoignable', 'launcher unreachable') }; }
  if (orderUi.key !== key || orderUi.open !== 'adopt') return;
  orderUi.diff = d; renderOrders(it);
}
function adoptForm(it, hd, pr) {
  const f = el('div', 'orderform confirm adopt'), d = orderUi.diff || {}, kind = it.wait && it.wait.refusalKind;
  if (d.loading) { f.append(el('div', 'meta', T('Lecture du diff auprès du lanceur…', 'Reading the diff from the launcher…'))); return f; }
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
  let j = null; try { j = await postJson('/api/launcher/abandon-reason', { hd, kind }); } catch {}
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
    const c = el('button', 'quick', go ? T('✨ consigne tirée du diagnostic…', '✨ instruction from the diagnosis…') : T('✨ motif tiré du diagnostic…', '✨ reason from the diagnosis…'));
    c.id = AI_ID[kind]; c.disabled = true; return c;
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
  const key = it.key; orderUi.busy = true; orderUi.result = null; renderOrders(it);
  let res;
  try {
    const r = await fetch('/api/launcher/order', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd: String(it.run.hd), ...o }) });
    const j = await r.json().catch(() => ({}));
    res = !r.ok || j.error ? { ok: false, text: '⛔ ' + (j.error || T('ordre refusé (' + r.status + ')', 'order refused (' + r.status + ')')) } : { ok: true, text: '✅ ' + (j.message || T('ordre transmis', 'order sent')) };
  } catch { res = { ok: false, text: T('⛔ lanceur injoignable', '⛔ launcher unreachable') }; }
  if (orderUi.key !== key) return;
  const arm = res.ok && o.order === 'go' && orderUi.arm;
  // Feu vert accepté : le lanceur n'écrit le run `go` et la nouvelle étape que quelques secondes après avoir répondu.
  // D'ici là la vue relue redisait « Feu vert attendu » et reproposait le geste : retenu comme pour une carte (goHeldFor).
  if (res.ok && o.order === 'go') goHeld.set(String(it.run.hd), headDirOf(byKey(key) || it));
  orderUi.busy = false; orderUi.result = { ...res, order: o.order, at: Date.now() }; if (res.ok) { orderUi.open = null; orderUi.text = ''; orderUi.arm = false; }
  if (arm) await sendStanding(it, true);
  say(res.text.split('\n')[0]);
  renderOrders(it);
  // L'ordre accepté est DÉPOSÉ : le lanceur le prend à sa passe suivante, une à deux minutes plus tard (une livraison
  // déposée se lit déjà « livraison demandée », le serveur voit le fichier d'ordre). Relue tout de suite, puis de près
  // jusqu'à ce que la demande bouge — sinon le changement n'arrivait qu'avec la relecture des 30 s.
  if (res.ok) { runsTell({ hd: String(it.run.hd), held: goHeld.get(String(it.run.hd)) || null, watch: true }); loadRuns().then(() => watchOrder(String(it.run.hd))); }
  else setTimeout(loadRuns, 3000);
}
// Après un ordre accepté : la demande relue toutes les 5 s, trois minutes au plus, jusqu'à ce que son attente change
// (étape, date, ordre pris par le lanceur) par rapport à celle lue juste après l'ordre.
let orderWatch = null;
// Un abandon ne change pas l'attente (souvent aucune) : son issue, faite ou refusée, compte aussi.
const waitSig = hd => { const w = ((runData && runData.waiting) || []).find(x => String(x.hd) === hd), of = l => ((runData && runData[l]) || []).find(x => String(x.hd) === hd);
  return [w ? [w.stage, w.since, !!w.dropped].join('|') : '', (of('abandoned') || {}).at, (of('abandonRefused') || {}).at].join('#'); };
function watchOrder(hd) {
  if (orderWatch) clearInterval(orderWatch);
  const sig = waitSig(hd), until = Date.now() + 180000; let reading = false;
  orderWatch = setInterval(async () => {
    if (reading) return;
    reading = true; try { await loadRuns(); } finally { reading = false; }
    if (Date.now() > until || waitSig(hd) !== sig) { clearInterval(orderWatch); orderWatch = null; }
  }, 5000);
}

// ── Après un redémarrage de Windows : sessions qui étaient ouvertes, à rouvrir d'un coup ──
const rebootPick = new Map();       // sessionId -> coché ?
async function reopenMany(ids) {
  if (!ids.length) return say(T('aucune session cochée', 'no session ticked'));
  say(T('réouverture de ' + plural(ids.length, 'session', 'sessions') + '…', 'reopening ' + plural(ids.length, 'session', 'sessions') + '…'));
  try {
    const r = await (await fetch('/api/reopen-many', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ ids }) })).json();
    say(r.error ? T('refusé : ', 'refused: ') + r.error : T(plural(r.opened, 'onglet ouvert', 'onglets ouverts') + (r.skipped ? ' (' + r.skipped + ' ignorée(s))' : '') + ' — les sessions réapparaissent dans quelques secondes', plural(r.opened, 'tab opened', 'tabs opened') + (r.skipped ? ' (' + r.skipped + ' skipped)' : '') + ' — the sessions reappear in a few seconds'));
  } catch { say(T('échec de la demande', 'request failed')); }
  tick();
}
// SANTÉ DU RELAIS d'accès distant (Tailscale) : le serveur PRINCIPAL la donne dans l'état (`server.relay`). En local seulement
// — à distance, la page n'arrive que si le relais marche. Un clic le relance : relais redémarré s'il est arrêté,
// identité Tailscale et `tailscale serve` relus, sans redémarrer le serveur.
let relayBusy = false;
function relayTitle(r) {
  if (r.ok) return T('Accès distant prêt', 'Remote access ready') + (r.url ? ' : ' + r.url : '') + '\n' + T('Clic : revérifier', 'Click: check again');
  return T('Accès distant coupé', 'Remote access down') + ' :\n· ' + r.problems.join('\n· ') + (r.fix ? '\n' + T('À lancer : ', 'Run: ') + r.fix : '') + '\n' + T('Clic : relancer le relais', 'Click: restart the relay');
}
function renderRelay(r) {
  // Coupé : dit en tête de colonne, en rouge. Prêt : une ligne du menu « ⋯ », rien en tête.
  const b = $('relaybtn'), k = $('relayok'), ok = !REMOTE && !!r && r.ok;
  if (k) { k.hidden = !ok; if (ok) { k.disabled = relayBusy || !canWrite; k.title = relayTitle(r); k.querySelector('.lb').textContent = relayBusy ? '…' : T('Accès distant prêt', 'Remote access ready'); } }
  if (REMOTE || !r) { b.hidden = true; return; }
  b.hidden = r.ok && !relayBusy; b.disabled = relayBusy || !canWrite;
  b.classList.toggle('ko', !r.ok);
  b.textContent = relayBusy ? '📡 …' : r.ok ? '📡' : '📡 ' + T('accès distant coupé', 'remote access down');
  b.title = relayTitle(r);
}
async function restartRelay() {
  if (relayBusy) return;
  relayBusy = true; renderRelay(data && data.server && data.server.relay);
  say(T('relance du relais d’accès distant…', 'restarting the remote-access relay…'));
  try {
    const r = await post('/api/relay/restart');
    if (r && r.error) say(r.error);
    else if (r && r.ok) say(T('accès distant prêt', 'remote access ready') + (r.url ? ' : ' + r.url : ''));
    else if (r && r.problems) say(T('accès distant toujours coupé : ', 'remote access still down: ') + r.problems.join(' · ') + (r.fix ? ' — ' + T('lancer ', 'run ') + r.fix : ''));
    if (r && r.problems && data && data.server) data.server.relay = r;
  } catch { say(T('échec de la demande', 'request failed')); }
  relayBusy = false; renderRelay(data && data.server && data.server.relay);
}
$('relaybtn').addEventListener('click', restartRelay); $('relayok').addEventListener('click', restartRelay);

// « Lancée mais rien ne tourne » : bandeau en tête de liste, jusqu'à ce que la session démarre (il part alors seul) ou
// qu'on l'écarte. Cause probable : question d'approbation du dossier (dossier non approuvé, worktree neuf), sinon
// l'onglet lui-même (erreur, worktree non créé, onglet fermé).
function launchBanner(l) {
  const when = new Date(l.at).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' });
  const b = el('div', 'rbanner launchlate');
  const head = el('div', 'lh', T('⚠ Nouvelle session lancée à ' + when + ' — rien ne tourne', '⚠ New session launched at ' + when + ' — nothing is running'));
  const x = el('button', 'x', '✕'); x.title = T('Écarter ce signal', 'Dismiss this alert');
  x.onclick = e => { e.stopPropagation(); dismissLaunch(l.id); };
  head.append(x);
  const cause = l.trust
    ? T('Probablement bloquée sur la question d’approbation du dossier (« Do you trust the files in this folder? ») : répondez dans l’onglet.', 'Probably waiting on the folder trust question ("Do you trust the files in this folder?"): answer in the tab.')
    : T('Aucune session n’a démarré : regardez l’onglet (erreur au lancement, worktree non créé, onglet fermé ?).', 'No session started: check the tab (launch error, worktree not created, tab closed?).');
  b.append(head, el('div', 'ld', (l.worktree ? T('worktree neuf · ', 'new worktree · ') : '') + (short(l.cwd) || l.cwd)), el('div', 'ld', cause));
  if (l.prompt) b.append(el('div', 'ld lp', '« ' + l.prompt + ' »'));
  b.title = l.cwd + T('\nLe signal disparaît seul dès que la session démarre.', '\nThe alert goes away by itself as soon as the session starts.');
  return b;
}
async function dismissLaunch(id) {
  if (!canWrite) return say(T('lecture seule à distance', 'read-only remotely'));
  try {
    await (await fetch('/api/launch-dismiss', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id }) })).json();
    data.launches = (data.launches || []).filter(l => l.id !== id); renderList(); say(T('signal écarté', 'alert dismissed'));
  } catch { say(T('échec de la demande', 'request failed')); }
}
async function dismissReboot() { try { await post('/api/reboot-dismiss'); say(T('liste d\'avant le redémarrage oubliée', 'pre-restart list dismissed')); } catch { say(T('échec de la demande', 'request failed')); } tick(); }
function rebootPanel() {
  const rb = data.reboot; if (!rb) return null;
  const open = localStorage.getItem('sd.rebootOpen') !== '0';
  const box = el('div', 'reboot' + (open ? '' : ' folded'));
  const rt = el('button', 'rt'); rt.type = 'button'; rt.setAttribute('aria-expanded', String(open));
  rt.title = open ? T('Replier la liste', 'Collapse the list') : T('Déplier la liste', 'Expand the list');
  rt.onclick = () => { localStorage.setItem('sd.rebootOpen', open ? '0' : '1'); renderDetail(true); };
  rt.append(el('span', 'car', open ? '▾' : '▸'), ' ', T('Windows a redémarré — ' + plural(rb.sessions.length, 'session était ouverte', 'sessions étaient ouvertes') + ' le ' + new Date(rb.at).toLocaleString(LOCALE), 'Windows restarted — ' + plural(rb.sessions.length, 'session was open', 'sessions were open') + ' on ' + new Date(rb.at).toLocaleString('en-GB')));
  const npick = rb.sessions.filter(s => rebootPick.get(s.sessionId) !== false).length;
  if (!open) rt.append(el('span', 'rm', T(' · ' + npick + ' cochée' + (npick > 1 ? 's' : ''), ' · ' + npick + ' selected')));
  box.append(rt);
  const ul = el('div', 'rl');
  for (const s of rb.sessions) {
    if (!rebootPick.has(s.sessionId)) rebootPick.set(s.sessionId, true);
    const lab = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = rebootPick.get(s.sessionId); cb.onchange = () => rebootPick.set(s.sessionId, cb.checked);
    lab.append(cb, el('span', null, s.title), el('span', 'rm', (s.pr ? 'PR #' + s.pr + ' · ' : '') + T('active il y a ' + ago(data.now - s.lastActivity), 'active ' + ago(data.now - s.lastActivity) + ' ago')));
    ul.append(lab);
  }
  if (open) box.append(ul);
  const act = el('div', 'actions');
  const b1 = el('button', 'primary', T('Rouvrir la sélection', 'Reopen selected')); b1.onclick = () => reopenMany(rb.sessions.map(s => s.sessionId).filter(id => rebootPick.get(id)));
  const b2 = el('button', null, T('Tout cocher / décocher', 'Tick / untick all')); b2.onclick = () => { const all = rb.sessions.every(s => rebootPick.get(s.sessionId)); rb.sessions.forEach(s => rebootPick.set(s.sessionId, !all)); renderDetail(true); };
  const b3 = el('button', null, T('Ignorer', 'Dismiss')); b3.title = T('Ne plus proposer ces sessions (elles restent dans « Fermées, reprenables »)', 'Stop offering these sessions (they stay in "Closed, reopenable")'); b3.onclick = () => dismissReboot();
  act.append(b1, ...(open ? [b2] : []), b3); box.append(act);
  if (open) box.append(el('div', 'hint', T('Un onglet Windows Terminal par session, chacune reprise où elle s’était arrêtée (claude --resume).', 'One Windows Terminal tab per session, each resumed where it stopped (claude --resume).')));
  return box;
}

function prLink(it) {
  if (!it.pr || !/^https:\/\/github\.com\//.test(it.prUrl || '')) return null;
  const a = el('a', null, 'PR #' + it.pr); a.href = it.prUrl; a.target = '_blank'; a.rel = 'noopener'; a.onclick = e => e.stopPropagation(); return a;
}

/** Puce « poste » d'une session d'un autre poste : clic = ne montrer que ce poste. */
function machineTag(it) {
  const t = el('span', 'tag mach', '🖧 ' + it.machine);
  t.title = T('Session du poste « ' + it.machine + ' » — clic : ne montrer que ce poste', 'Session on machine "' + it.machine + '" — click: show only this machine');
  t.onclick = e => { e.stopPropagation(); const q = $('q'), tok = 'poste:' + it.machine; q.value = norm(q.value).split(/\s+/).includes(tok) ? q.value.split(/\s+/).filter(x => norm(x) !== tok).join(' ') : (q.value.trim() + ' ' + tok).trim(); renderList(); };
  return t;
}
// La liste se reconstruit à chaque rendu (toutes les 1 à 2 s). Remplacer ses nœuds perdait des clics : appui sur un
// en-tête de groupe, rendu, relâché sur le nouvel en-tête — le navigateur n'envoie pas de click (appui et relâché sur
// deux nœuds différents), le groupe ne se repliait pas. On construit hors du document puis on REPORTE sur les nœuds en
// place : un nœud de même clé (data-key : ligne ou en-tête de groupe) ou, sans clé, de même balise au même rang est
// gardé et mis à jour (attributs, texte, gestionnaires on…). Bonus : l'ancrage du défilement du navigateur marche
// (les nœuds restent), une ligne qui grandit au-dessus ne fait plus sauter ce qu'on lit.
const MORPH_HANDLERS = ['onclick', 'ondblclick', 'onmousedown', 'onmouseup', 'onpointerdown', 'onchange', 'oninput', 'onkeydown'];
function morphChildren(cur, next) {
  const keyOf = n => n.nodeType === 1 && n.dataset && n.dataset.key || '';
  const same = (o, n) => o.nodeType === n.nodeType && (o.nodeType !== 1 || o.tagName === n.tagName);
  // Un nœud n'est DÉPLACÉ que si l'ordre change vraiment : un déplacement retire le nœud du document, et un clic
  // commencé dessus est perdu comme avant. D'abord, retirer ce qui ne servira pas (clé absente du nouveau rendu, clé
  // en double : la même session peut figurer deux fois), sinon ce nœud resterait en travers et TOUS les suivants
  // seraient déplacés devant lui, à chaque rendu.
  const want = new Set([...next.childNodes].map(keyOf).filter(Boolean)), keyed = new Map();
  for (const c of [...cur.childNodes]) { const k = keyOf(c); if (!k) continue; if (want.has(k) && !keyed.has(k)) keyed.set(k, c); else c.remove(); }
  let at = cur.firstChild;
  for (const n of [...next.childNodes]) {
    const k = keyOf(n);
    if (k) while (at && !keyOf(at)) { const nx = at.nextSibling; at.remove(); at = nx; }   // nœud sans clé à la place d'une ligne : périmé
    let o = k ? keyed.get(k) : at && !keyOf(at) && same(at, n) ? at : null;
    if (k) keyed.delete(k);
    if (!o || !same(o, n)) { cur.insertBefore(n, at); continue; }
    if (o === at) at = at.nextSibling; else cur.insertBefore(o, at);
    if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; continue; }
    for (const x of [...o.attributes]) if (!n.hasAttribute(x.name)) o.removeAttribute(x.name);
    for (const x of n.attributes) if (o.getAttribute(x.name) !== x.value) o.setAttribute(x.name, x.value);
    for (const h of MORPH_HANDLERS) if (o[h] !== n[h]) o[h] = n[h];
    if ('checked' in n && o.checked !== n.checked) o.checked = n.checked;
    morphChildren(o, n);
  }
  while (at) { const nx = at.nextSibling; at.remove(); at = nx; }
}
function renderList() {
  spinPhase();
  const tokens = norm($('q').value).split(/\s+/).filter(t => t && !isBareFilter(t));   // « tag: » en cours de frappe : pas encore un filtre
  // Les fermées masquées ne réapparaissent que dans une recherche (étiquetées « masquée »).
  const items = allItems().filter(it => (!favOnly || it.fav) && (!it.hidden || tokens.some(t => !isStateToken(t))) && tokens.every(t => tagMatch(it, t) ?? it.hay.includes(t)));
  $('favonly').className = favOnly ? 'on' : '';
  $('sortbtn').className = sortMode === 'created' ? 'on' : '';
  $('lb-sortbtn').textContent = sortMode === 'created' ? T('Tri : date de création', 'Sort: creation date') : T('Tri : dernière activité', 'Sort: last activity');
  $('sortbtn').title = sortMode === 'created' ? T('Trié par date de création (la plus récente d’abord) — clic : par dernière activité', 'Sorted by creation date (newest first) — click: by last activity') : T('Trié par dernière activité — clic : par date de création', 'Sorted by last activity — click: by creation date');
  const expandAll = tokens.length || favOnly;     // recherche ou filtre favoris : on cherche aussi dans les groupes repliés
  const list = el('div'); flat = [];   // construite hors du document, reportée sur #list à la fin (morphChildren)
  if (data.reboot) {               // après un redémarrage de Windows : rappel en tête, la vue d'ensemble propose la réouverture
    const b = el('div', 'rbanner', T('↻ ' + plural(data.reboot.sessions.length, 'session ouverte', 'sessions ouvertes') + ' avant le redémarrage — rouvrir…', '↻ ' + plural(data.reboot.sessions.length, 'session open', 'sessions open') + ' before the restart — reopen…'));
    b.title = T('Afficher la liste dans la vue d\'ensemble', 'Show the list in the overview'); b.onclick = () => select(null); list.append(b);
  }
  // Nouvelle session lancée il y a plus d'une minute sans qu'aucune session n'ait démarré (serveur : launch-watch.ts).
  for (const l of data.launches || []) list.append(launchBanner(l));
  // Sujets transférés par un collègue (module « team ») : en tête tant qu'ils ne sont ni acceptés ni écartés.
  for (const i of teamPending(data.team)) list.append(teamBanner(i));
  // Brouillons de nouvelle session : en tête, avant tout. Recherche : seulement ceux qui correspondent ; filtre favoris : aucun.
  const drafts = favOnly ? [] : (data.drafts || []).filter(d => tokens.every(t => norm(draftHay(d)).includes(t)));
  if (drafts.length) {
    const isCollapsed = !expandAll && collapsed.has('drafts');
    const head = el('div', 'grp');
    head.append(el('span', 'car', isCollapsed ? '▸' : '▾'), el('span', null, T('📝 Brouillons', '📝 Drafts')), el('span', 'n', drafts.length));
    head.dataset.key = 'g:drafts';
    head.title = T('Nouvelles sessions enregistrées sans être lancées — clic sur une ligne : la relire, la modifier, la lancer', 'New sessions saved without being launched — click a row: read it, edit it, launch it');
    head.onclick = () => { collapsed.has('drafts') ? collapsed.delete('drafts') : collapsed.add('drafts'); localStorage.setItem('cc.collapsed', JSON.stringify([...collapsed])); renderList(); };
    list.append(head);
    if (!isCollapsed) for (const d of drafts) {
      const row = el('div', 'row-s draft' + (newMode && newPrefill && newPrefill.draft && newPrefill.draft.id === d.id ? ' sel' : ''));
      row.append(el('span', 'dot'), el('span', 't', draftTitle(d)), el('span', 'age', ago(data.now - d.updatedAt)));
      row.append(el('span', 'sub', [short(d.cwd) || T('dossier à choisir', 'folder to choose'), d.branch && '⎇ ' + d.branch, d.forkFrom && '⑂ ' + (d.forkTitle || d.forkFrom.slice(0, 8)), d.attachments.length && '📎 ' + d.attachments.length].filter(Boolean).join(' · ')));
      row.title = d.prompt.slice(0, 600) || draftTitle(d); row.onclick = () => openDraft(d);
      list.append(row);
    }
  }
  // Consultées récemment : raccourci en tête de liste. Pas pendant une recherche ou le filtre favoris (bruit),
  // et ces lignes n'entrent pas dans la navigation ↑ ↓ (la session y figure déjà dans son groupe d'état).
  if (!expandAll) {
    const all = new Map(allItems().filter(it => !it.hidden).map(it => [it.key, it]));
    const rec = recent.filter(r => all.has(r.k)).slice(0, RECENT_SHOWN);
    if (rec.length) {
      const isCollapsed = collapsed.has('recent');
      const head = el('div', 'grp');
      head.append(el('span', 'car', isCollapsed ? '▸' : '▾'), el('span', null, T('Consultées récemment', 'Recently viewed')), el('span', 'n', rec.length));
      head.dataset.key = 'g:recent';
      head.title = T('Les dernières sessions ouvertes dans cette page  ( b : revenir à la précédente )', 'The last sessions opened in this page  ( b: back to the previous one )');
      head.onclick = () => { collapsed.has('recent') ? collapsed.delete('recent') : collapsed.add('recent'); localStorage.setItem('cc.collapsed', JSON.stringify([...collapsed])); renderList(); };
      list.append(head);
      if (!isCollapsed) for (const r of rec) {
        const it = all.get(r.k);
        const row = el('div', 'row-s ' + (it.look || it.state) + (it.key === selected ? ' sel' : ''));
        const tt = el('span', 't'); if (it.fav) tt.append(el('span', 'star', '★ ')); tt.append(label(it));
        row.append(el('span', 'dot'), tt, el('span', 'age', T('vue il y a ' + ago(Date.now() - r.at), 'viewed ' + ago(Date.now() - r.at) + ' ago')));
        row.append(todoPill(el('span', 'sub', it.kind === 'run' ? runSub(it) : it.kind === 'pass' ? passSub(it) : (it.kind === 'closed' ? T('fermée — terminal disparu', 'closed — terminal gone') : LABEL[it.state]) + (it.lastPrompt ? ' · ' + it.lastPrompt : '')), it));
        row.title = label(it); row.onclick = () => select(it.key); row.ondblclick = () => primary(it);
        list.append(row);
      }
    }
  }
  // Mosaïque ouverte dans une autre fenêtre : elle montre déjà ce qui attend. « À traiter » passe sous « Inactives » et se
  // replie (son compteur reste) ; un clic sur son titre le déplie, jusqu'à ce que la mosaïque se ferme.
  const mosaicSeen = mosaicElsewhere(); if (!mosaicSeen) mosaicTodoOpen = false;
  for (const g of listGroups(groupList(), mosaicSeen)) {
    const mosaicFold = mosaicSeen && g.key === 'todo';
    // 🤖 et automates : « à toi » (runTodo) tout en haut, puis en cours (runs, passes et autres claude -p), puis du plus
    // récent au plus ancien.
    const live = it => it.kind === 'run' ? it.run.running : it.kind === 'pass' ? it.running : isLive(it);
    const mine = it => it.todo ? 1 : 0;
    const byTime = g.key === 'auto' || !!g.auto;
    const rows = items.filter(it => g.states.includes(it.state)).sort(sortMode === 'created'
      ? (byTime ? (a, b) => (mine(b) - mine(a)) || (live(b) - live(a)) || createdOf(b) - createdOf(a) : (a, b) => owedFirst(a, b) || (b.fav - a.fav) || createdOf(b) - createdOf(a))
      : byTime ? (a, b) => (mine(b) - mine(a)) || (live(b) - live(a)) || (b.at || b.since) - (a.at || a.since)
      : (a, b) => owedFirst(a, b) || (b.fav - a.fav) || (g.asc ? (TODO.indexOf(a.state) - TODO.indexOf(b.state) || a.since - b.since) : b.since - a.since));
    if (!rows.length && (g.key !== 'todo' || expandAll) && !(g.auto && !expandAll)) continue;   // « À traiter » et les automates restent visibles même vides
    const isCollapsed = !expandAll && (mosaicFold ? !mosaicTodoOpen : collapsed.has(g.key));
    // 🤖 replié : on garde sous les yeux ce qui compte — en cours, en échec, PR qui attend l'utilisateur.
    const urgent = g.key === 'auto' ? rows.filter(it => live(it) || it.look === 'waiting' || it.look === 'ask') : g.auto ? rows.filter(it => live(it) || it.look === 'waiting') : [];
    const head = el('div', 'grp'); head.dataset.key = 'g:' + g.key;
    const gTitle = g.key === 'auto' ? autoTitle(g.title, rows) : g.auto ? g.title + (autoGroupTitle(g.auto) ? ' — ' + autoGroupTitle(g.auto) : '') : g.title;
    head.append(el('span', 'car', isCollapsed ? '▸' : '▾'), el('span', null, gTitle + (g.key === 'closed' && closedData.days ? T(' · ' + closedData.days + ' j', ' · ' + closedData.days + ' d') : '')), el('span', 'n', rows.length));
    if (g.auto) head.title = T('Passes du jour qui ont agi ou échoué, et la passe en cours. Les passes sans effet sont comptées ici sans ligne. Replié : seulement en cours et en échec.', "Today's passes that acted or failed, and the running pass. Passes with no effect are counted here without a row. Collapsed: only running and failed.") + (g.auto.last ? T('\nDernière passe : ', '\nLast pass: ') + g.auto.last.summary : '');
    if (g.key === 'auto') head.title = T('Demandes du lanceur : celles qui t’attendent (jusqu’à 7 jours), celles qui ont tourné depuis minuit et tout run en cours, plus les autres claude -p. « 👉 à toi » : les demandes qui attendent ton feu vert, ta validation ou ta réponse. Replié : seulement en cours, en échec et à toi. L’historique long est dans la vue 🤖 ( l ).', 'Launcher requests: those waiting for you (up to 7 days), those that ran since midnight and any running run, plus the other claude -p. "👉 for you": the requests waiting for your go-ahead, your approval or your answer. Collapsed: only running, failed and for you. The long history is in the 🤖 view ( l ).');
    if (g.key === 'todo' && rows.some(it => it.state === 'done' || it.state === 'ask')) {
      const all = el('a', null, T('tout marquer vu', 'mark all seen')); all.href = '#'; all.style.textTransform = 'none'; all.style.letterSpacing = '0'; all.style.fontWeight = '400';
      all.onclick = async e => { e.preventDefault(); e.stopPropagation(); try { await post('/api/ack?all=1'); say(T('sessions terminées marquées comme vues', 'finished sessions marked as seen')); tick(); } catch {} };
      head.insertBefore(all, head.lastChild);
    }
    // Inactives dont la réponse est attendue : leur nombre dans le titre ; un clic ne montre plus qu'elles (2e clic : toutes).
    const owedN = g.key === 'idle' ? rows.filter(it => it.owed).length : 0;
    if (owedN) {
      const on = activeState() === 'owed';
      const a = el('a', 'lnk', on ? T('tout afficher', 'show all') : T('👉 ' + owedN + ' à répondre', '👉 ' + owedN + ' to answer')); a.href = '#';
      a.title = on ? T('Filtre actif — clic : afficher toutes les sessions', 'Filter on — click: show all sessions')
        : T('Sessions déjà vues dont le dernier message attend encore ta réponse — clic : ne montrer qu’elles', 'Sessions already seen whose last message still waits for your answer — click: show only these');
      a.onclick = e => { e.preventDefault(); e.stopPropagation(); filterState('owed'); };
      head.insertBefore(a, head.lastChild);
    }
    if (g.key === 'closed' && !expandAll) {
      const merged = rows.filter(it => it.prInfo && it.prInfo.state === 'MERGED');
      if (merged.length) {
        const a = el('a', 'lnk', T('masquer les ' + merged.length + ' à PR mergée', 'hide the ' + merged.length + ' with a merged PR')); a.href = '#';
        a.title = T('Retire de la liste les sessions fermées dont la PR est mergée (réversible, transcripts intacts)', 'Removes from the list the closed sessions whose PR is merged (reversible, transcripts untouched)');
        a.onclick = e => { e.preventDefault(); e.stopPropagation(); setHidden(merged, true); };
        head.insertBefore(a, head.lastChild);
      }
    }
    head.onclick = () => { collapsed.has(g.key) ? collapsed.delete(g.key) : collapsed.add(g.key); localStorage.setItem('cc.collapsed', JSON.stringify([...collapsed])); renderList(); };
    if (mosaicFold) {   // ce pli-là n'est pas un réglage : il ne touche pas aux groupes repliés gardés dans le navigateur
      head.onclick = () => { mosaicTodoOpen = !mosaicTodoOpen; renderList(); };
      head.title = T('La mosaïque ouverte dans une autre fenêtre montre déjà ces sessions.', 'The mosaic open in another window already shows these sessions.') + (isCollapsed ? T(' Clic : les afficher ici aussi.', ' Click: show them here too.') : '');
    }
    list.append(head);
    if (isCollapsed && !urgent.length) continue;
    if (!rows.length && g.auto) continue;
    if (!rows.length) { const e = el('div', 'row-s empty'); e.append(el('span'), el('span', 'sub', T('rien à traiter', 'nothing to handle'))); e.style.cursor = 'default'; list.append(e); continue; }
    for (const it of isCollapsed ? urgent : rows) {
      flat.push(it.key);
      const r = el('div', 'row-s ' + (it.look || it.state) + (it.kind === 'run' || it.kind === 'pass' ? ' run' : '') + (it.key === selected ? ' sel' : ''));
      r.dataset.key = it.key;
      const tt = el('span', 't'); if (it.fav) tt.append(el('span', 'star', '★ ')); tt.append(label(it));
      { const d = driftTag(it); if (d) tt.append(d); }
      if (it.hidden) tt.append(el('span', 'tag hid', T('masquée', 'hidden')));
      if (it.machine) tt.append(machineTag(it));
      const age = el('span', 'age'); if (it.model) age.append(modelBadge(it.model, true)); r.append(el('span', 'dot'), tt, age); if (it.tokens) age.append(ctxGauge(it.tokens, true), ' · '); age.append((sortMode === 'created' ? T('créée il y a ' + ago(data.now - createdOf(it)), 'created ' + ago(data.now - createdOf(it)) + ' ago') : ago(data.now - it.since)));
      const merged = (closable(it) ? closableText(it) + ' · ' : it.prInfo && it.prInfo.state === 'MERGED' ? T('PR mergée · ', 'PR merged · ') : '') + (it.status === 'shell' && it.state !== 'shell' ? T('commande en arrière-plan · ', 'background command · ') : '');
      const sub = el('span', 'sub', it.kind === 'run' ? runSub(it) : it.kind === 'pass' ? passSub(it) : isLive(it) ? merged + (it.state === 'idle' ? (it.lastPrompt || it.name) : LABEL[it.state] + (it.lastPrompt ? ' · ' + it.lastPrompt : '')) : T('fermée · ', 'closed · ') + merged + (it.lastPrompt || short(it.cwd)));
      if (isLive(it) && it.state === 'busy') sub.replaceChildren(merged, spinVerb(it), it.lastPrompt ? ' · ' + it.lastPrompt : '');
      r.append(todoPill(sub, it));
      const chips = tagChips(it, 'tags'); if (chips) r.append(chips);
      const inb = teamsInboundOf(it);
      if (inb) { const x = el('span', 'tw inb', T('📥 demande Teams de ' + (inb.chatLabel || inb.from), '📥 Teams request from ' + (inb.chatLabel || inb.from))); x.title = T('Session ouverte automatiquement pour un message reçu en direct sur Teams : elle propose une réponse, rien ne part sans toi', 'Session opened automatically for a direct message received on Teams: it suggests a reply, nothing is sent without you'); r.append(x); }
      const tws = teamsWaitsOf(it);
      if (tws.length) {
        const tw = el('span', 'tw' + (tws.some(w => w.status === 'replied') ? ' rep' : tws.some(w => w.alertedAt) ? ' alert' : ''), teamsWaitLine(tws[0], data.now, hostOf(it, data).teams.reminders) + (tws.length > 1 ? ' · +' + (tws.length - 1) : ''));
        tw.title = tws.map(w => teamsWaitLine(w, data.now, hostOf(it, data).teams.reminders) + T('\n  « ' + w.excerpt + ' »', '\n  "' + w.excerpt + '"')).join('\n');
        r.append(tw);
      }
      const sch = isLive(it) ? schedOf(it) : [];
      if (sch.length) { const x = el('span', 'tw sched', schedLine(sch[0], data.now) + (sch.length > 1 ? ' · +' + (sch.length - 1) : '')); x.title = schedList(it) + (schedFragile(it).length ? '\n\n' + SCHED_WARN : ''); r.append(x); }
      const mdt = isLive(it) ? mcpDownTag(it.mcpDown) : '';
      if (mdt) { const x = el('span', 'tw mcpdown', mdt); x.title = it.mcpDown.join('\n') + '\n\n' + MCP_DOWN_HINT(); r.append(x); }
      { const x = browserTagEl(it, 'tw'); if (x) r.append(x); }
      { const x = accountTagEl(it, 'tw'); if (x) r.append(x); }
      const vals = validationsOf(it), vb = validationBadge(vals);
      if (vb) { const x = el('span', 'tw val' + (vals.refused || vals.unqualified ? ' ref' : vals.expected ? ' pre' : ''), vb); x.title = vals.items.filter(i => !i.withdrawn).map(i => validationLine(i, data.now) + '\n  ' + i.question).join('\n'); r.append(x); }
      if (canWrite && closable(it)) {                    // « peut se fermer » (inactive, tout est mergé) : ✕ la ferme sans ouvrir la session
        const line = el('span', 'sug'), bx = el('button', 'sgo', T('✕ Fermer', '✕ Close'));
        bx.title = T('Inactive et tout est mergé : quitter la session (/exit, après confirmation) — la conversation reste reprenable depuis « Fermées »', 'Idle and everything is merged: quit the session (/exit, after confirmation) — the conversation stays reopenable from "Closed"');
        bx.onclick = e => { e.stopPropagation(); closeSession(it); };
        bx.ondblclick = e => e.stopPropagation();
        line.append(bx); r.append(line);
      }
      const sp = canWrite && isLive(it) && (it.status === 'idle' || it.status === 'shell') ? suggestionOf(it, it.suggestion) : null;
      if (sp && sp.guessed) {                            // proposition de repli : ▶ l'envoie comme un texte tapé
        const line = el('span', 'sug guess'), go = el('button', 'sgo', '▶');
        go.title = T('Envoyer cette réponse', 'Send this reply');
        go.onclick = e => { e.stopPropagation(); launchSuggestion(it, sp.text, true); };
        go.ondblclick = e => e.stopPropagation();
        const sh = stepHint(it.steps, sp.text);
        line.append(go, el('span', 'stx', '💭 ' + sp.text + (sh ? ' → ' + sh : ''))); line.title = GUESS_TIP() + '\n' + sp.text + (sh ? '\n→ ' + sh : ''); r.append(line);
      }
      const sg = sp && !sp.guessed && sp.text;
      if (sg) {                                          // proposition de Claude Code : ▶ la lance sans ouvrir la session
        const line = el('span', 'sug'), cut = sg.endsWith('…');
        const go = el('button', 'sgo', '▶');
        go.title = cut ? T('Coupée à l’écran : lancée telle que Claude Code l’a écrite (Tab puis Entrée dans le terminal)', 'Cut off on screen: launched as Claude Code wrote it (Tab then Enter in the terminal)') : T('Lancer cette proposition (revérifiée à l’écran juste avant)', 'Launch this suggestion (checked again on screen just before)');
        go.onclick = e => { e.stopPropagation(); launchSuggestion(it, sg); };
        go.ondblclick = e => e.stopPropagation();
        const sh = stepHint(it.steps, sg);
        line.append(go, el('span', 'stx', '💡 ' + sg + (sh ? ' → ' + sh : ''))); line.title = T('Proposition de Claude Code : ' + sg, 'Claude Code suggestion: ' + sg) + (sh ? '\n→ ' + sh : ''); r.append(line);
      }
      r.title = label(it) + (it.model ? T('\nmodèle : ', '\nmodel: ') + it.model : '') + (it.tokens ? T('\ncontexte : ' + it.tokens.toLocaleString(LOCALE) + ' tokens', '\ncontext: ' + it.tokens.toLocaleString('en-GB') + ' tokens') : '');
      r.onclick = () => select(it.key);
      r.ondblclick = () => primary(it);
      list.append(r);
    }
  }
  if (!flat.length && expandAll) list.append(el('div', 'grp', favOnly && !tokens.length ? T('Aucun favori — touche f sur une session', 'No favourites — press f on a session') : T('Aucun résultat', 'No results')));
  morphChildren($('list'), list);
  { const n = launcherOff() ? 0 : allItems().filter(it => it.kind === 'run' && it.todo).length, b = $('launchn'); if (b) b.textContent = badgeText(n); }
  const unread = data.notifs.filter(nf => nf.at > Number(localStorage.getItem('cc.notifSeen') || 0)).length; $('belln').textContent = badgeText(unread);
  const todo = allItems().filter(it => TODO.includes(it.state)).length;
  document.title = (todo ? '(' + todo + ') ' : '') + appTitle(T('Sessions Claude Code', 'Claude Code sessions'), location.hostname);
  showFaviconBadge(todo > 0);
  refreshHoverCard();
}

// Icône d'onglet : celle de favicon.svg, avec une pastille rouge quand des sessions t'attendent (le « (n) » du titre,
// visible même quand l'onglet est trop étroit pour son titre). favicon.svg est lu une fois ; l'icône à pastille est
// posée en data:, sans autre requête. Pure : testée.
function faviconBadged(svg) {
  if (typeof svg !== 'string' || !/<\/svg>\s*$/.test(svg)) return null;
  return svg.replace(/<\/svg>\s*$/, '  <circle cx="50" cy="14" r="12" fill="#ff3b30" stroke="#1f1e1c" stroke-width="4"/>\n</svg>\n');
}
let favSvg = null, favBadge = null;   // texte de favicon.svg une fois lu ; pastille affichée (null : à poser)
function showFaviconBadge(on) {
  if (on === favBadge) return;
  favBadge = on;
  const links = [...document.querySelectorAll('link[rel=icon]')];
  if (!on) { for (const l of links) l.href = l.dataset.href ?? l.href; return; }
  const put = svg => {
    const b = faviconBadged(svg); if (!b || !favBadge) return;
    // Toutes les icônes d'onglet : le navigateur choisit l'une d'elles, la PNG comprise ; chacune rend sa propre adresse sans pastille.
    for (const l of links) { l.dataset.href ??= l.getAttribute('href'); l.href = 'data:image/svg+xml,' + encodeURIComponent(b); }
  };
  if (favSvg) put(favSvg);
  else fetch('/favicon.svg').then(r => r.ok ? r.text() : Promise.reject(new Error(String(r.status)))).then(t => { favSvg = t; put(t); }).catch(() => { favBadge = null; });   // hors ligne : réessayé au rendu suivant
}

// Survol d'une ligne de la liste : le dernier message de Claude (et sa proposition 💡), sans ouvrir la session.
// La ligne ne montre que TON dernier prompt et le bouton ▶ : pour savoir si la proposition vaut d'être lancée, il
// faut lire ce que Claude vient de dire. La liste est reconstruite à chaque rendu (toutes les 2 s) : la carte vit
// hors de la liste, l'écoute est déléguée à #list et renderList la rafraîchit. Pas de carte sur écran tactile ou
// étroit (pas de survol), ni pour la session déjà ouverte à droite (son message y est affiché).
const HOVER_DELAY = 350, CAN_HOVER = matchMedia('(hover: hover)');
let hoverKey = null, hoverShown = false, hoverTimer = null, hoverMuted = null;
function hoverCardEl() {
  let c = $('hovercard');
  if (!c) { c = el('div'); c.id = 'hovercard'; c.hidden = true; document.body.append(c); }
  return c;
}
function hideHoverCard() { clearTimeout(hoverTimer); hoverTimer = null; hoverShown = false; const c = $('hovercard'); if (c) c.hidden = true; }
function refreshHoverCard() {
  if (!hoverShown) return;
  const it = hoverKey && byKey(hoverKey), row = it && [...$('list').querySelectorAll('.row-s')].find(r => r.dataset.key === hoverKey);
  const reply = it && it.reply ? String(it.reply).trim() : '';
  if (!row || !reply || !CAN_HOVER.matches || NARROW.matches || hoverKey === selected) { const c = $('hovercard'); if (c) c.hidden = true; return; }
  const c = hoverCardEl(); c.className = it.look || it.state || '';
  const hp = suggestionOf(it, it.suggestion), hs = hp ? (hp.guessed ? '💭 ' : '💡 ') + hp.text : '';
  const sig = hoverKey + '\n' + reply + '\n' + hs;
  if (c.dataset.sig !== sig) {                     // même contenu : on ne touche pas au DOM (pas de saut de défilement)
    c.dataset.sig = sig; c.replaceChildren(el('div', 'hh', T('Dernier message de Claude', "Claude's last message")), mdBody('hb', reply));
    if (hs) c.append(el('div', 'hs', hs));
  }
  c.hidden = false;
  const a = $('list').getBoundingClientRect(), r = row.getBoundingClientRect();
  c.style.left = Math.round(zpx(a.right + 8)) + 'px';
  c.style.top = Math.round(zpx(Math.max(8, Math.min(r.top, innerHeight - c.getBoundingClientRect().height - 8)))) + 'px';
  const hb = c.querySelector('.hb'); hb.scrollTop = hb.scrollHeight;   // message long : c'est sa fin qui dit où on en est
}
function hoverRow(key) {
  if (key === hoverKey) return;
  hideHoverCard(); hoverKey = key; if (key !== hoverMuted) hoverMuted = null;
  if (!key || key === hoverMuted) return;
  hoverTimer = setTimeout(() => { hoverShown = true; refreshHoverCard(); }, HOVER_DELAY);
}
$('list').addEventListener('mouseover', e => { const r = e.target.closest ? e.target.closest('.row-s') : null; hoverRow(r && r.dataset.key ? r.dataset.key : null); });
$('list').addEventListener('mouseleave', () => hoverRow(null));
$('list').addEventListener('scroll', () => { if (hoverShown) refreshHoverCard(); }, { passive: true });
$('main').addEventListener('scroll', () => { const s = $('dstick'); if (s) s.classList.toggle('stuck', $('main').scrollTop > 0); }, { passive: true });   // filet sous le bandeau collant, seulement quand on a défilé
// PANNEAUX QUI DÉFILENT DANS MAIN (conversation, écran, prompts) : arrivé au bout d'un panneau, Chrome ne passe pas
// la molette à main — le bas du panneau restait caché sous la zone de réponse collée en bas (#compose), sans moyen
// de le faire remonter à la molette. On relaie donc le défilement à main, et lui seul (preventDefault : pas de double
// défilement quand le navigateur enchaîne de lui-même). Pure : (scrollTop, scrollHeight,
// clientHeight, deltaY) -> vrai si le panneau ne peut plus défiler dans ce sens.
function paneAtEdge(top, height, client, dy) {
  if (dy > 0) return top + client >= height - 1;
  if (dy < 0) return top <= 0;
  return false;
}
const PANES = '.convlist, pre#screen, .split .prompts, .split .ctxsess';   // .ctxsess : fiche de la session et attentes
$('main').addEventListener('wheel', e => {
  const m = $('main'), p = e.target.closest ? e.target.closest(PANES) : null;
  if (!p || !m.contains(p) || e.ctrlKey || !paneAtEdge(p.scrollTop, p.scrollHeight, p.clientHeight, e.deltaY)) return;
  const before = m.scrollTop; m.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? m.clientHeight : 1);
  if (m.scrollTop !== before) e.preventDefault();
}, { passive: false });
// Fait apparaître le bas d'un panneau s'il passe sous la zone de réponse collée en bas.
function revealPaneEnd(p) {
  const m = $('main'), c = $('compose'); if (!p || !c) return;
  const hidden = p.getBoundingClientRect().bottom - c.getBoundingClientRect().top;
  if (hidden > 0) m.scrollTop += hidden;
}
$('list').addEventListener('click', () => { hoverMuted = hoverKey; hideHoverCard(); });   // on ouvre la session : la carte ne masque pas le détail

// Sessions consultées : une session compte comme « vue » si elle reste sélectionnée 1,5 s (parcourir la
// liste au clavier ne pollue pas l'historique), ou aussitôt qu'on agit dessus (onglet, réouverture, réponse).
const RECENT_KEEP = 30, RECENT_SHOWN = 6;
let recent = (() => { try { return JSON.parse(localStorage.getItem('cc.recent') || '[]').filter(r => r && r.k); } catch { return []; } })();
let recentTimer = null;
function touchRecent(key) {
  if (!key) return;
  recent = [{ k:key, at:Date.now() }].concat(recent.filter(r => r.k !== key)).slice(0, RECENT_KEEP);
  localStorage.setItem('cc.recent', JSON.stringify(recent));
}
function back() {                                  // revenir à la session consultée juste avant
  const keys = new Set(allItems().map(it => it.key));
  const prev = recent.find(r => r.k !== selected && keys.has(r.k));
  if (!prev) { say(T('aucune autre session consultée récemment', 'no other recently viewed session')); return; }
  if (selected) touchRecent(selected);
  select(prev.k, true); touchRecent(prev.k); renderList();
}

// Écran étroit (téléphone) : liste OU détail, pas les deux. Ouvrir une session (ou le tableau, le lanceur…)
// passe au détail plein écran ; « ← Sessions », Échap ou le bouton retour du téléphone reviennent à la liste — le retour
// passe par l'historique de la page (voir « Navigation » plus bas), commun à tous les écrans.
// Sur grand écran la classe est posée aussi mais sans effet (la CSS ne s'en sert que sous 820 px).
const NARROW = matchMedia('(max-width: 820px)');   // lu aussi par la vue conversation, le texte d'écran et le survol
function setPane(detail) {
  if (detail === document.body.classList.contains('mdetail')) return;
  document.body.classList.toggle('mdetail', detail); if (detail) $('main').scrollTop = 0;
}
function setMobileTitle(text, state) {
  const t = $('mtitle'); t.className = 'chip ' + (state || ''); t.replaceChildren(); if (state) t.append(el('span', 'dot')); t.append(el('span', 't', text));
  document.title = appTitle((text.length > 60 ? text.slice(0, 59) + '…' : text) + T(' — Sessions Claude Code', ' — Claude Code sessions'), location.hostname);   // le menu de Précédent / Suivant liste les écrans par leur nom
}

// ── Navigation : l'adresse dit l'écran ouvert ──────────────────────────────────────────────────────────────────────
// Chaque écran a son adresse : ?sel=<clé> (session, run, passe), ?view=board|launcher|deploys|chats|new|bc, ?view=find&q=…,
// rien pour la vue d'ensemble. Changer d'écran ajoute une entrée d'historique : Précédent / Suivant (bouton, souris,
// Alt+←, téléphone) parcourent les écrans, F5 rouvre le même, l'adresse se copie. Un seul point d'écriture, syncRoute,
// appelé par renderDetail : les open*/close*/select n'ont rien à faire. Revenir à l'écran juste d'avant (Échap, Fermer,
// « ← Sessions ») RECULE dans l'historique au lieu d'empiler un doublon ; affiner une recherche remplace l'entrée.
// ?run= et ?pass= (notifications) restent des points d'entrée : une fois ouverts, l'adresse devient ?sel=.
function routeUrl(r) {
  const p = new URLSearchParams();
  if (r.view) p.set('view', r.view);
  if (r.view === 'find' && r.q) p.set('q', r.q);
  if (r.view === 'review' && r.dir) { p.set('dir', r.dir); if (r.pr) p.set('pr', String(r.pr)); }
  if (!r.view && r.sel) p.set('sel', r.sel);
  const s = p.toString(); return s ? '?' + s : '';
}
function routeParse(search) {
  const p = new URLSearchParams(search), v = p.get('view');
  if (v === 'review' && p.get('dir')) return /^[1-9]\d{0,8}$/.test(p.get('pr') || '') ? { view: v, dir: p.get('dir'), pr: Number(p.get('pr')) } : { view: v, dir: p.get('dir') };
  if (v && ['board', 'launcher', 'deploys', 'worktrees', 'hosts', 'chats', 'new', 'bc', 'find', 'mosaic'].includes(v)) return v === 'find' ? { view: v, q: p.get('q') || '' } : { view: v };
  return p.get('sel') ? { sel: p.get('sel') } : {};
}
// Que faire de l'historique pour aller à url, l'entrée courante étant st (history.state) et stack l'adresse de chaque
// entrée de la page par rang : rien, remplacer (1re entrée, recherche affinée, écran corrigé), reculer (l'écran demandé
// est celui juste d'avant) ou empiler.
function navStep(st, stack, url, replace) {
  if (!st || !st.sd) return { op: 'replace', idx: 0 };
  if (st.url === url) return { op: 'none', idx: st.idx };
  const find = u => /[?&]view=find(&|$)/.test(u);
  if (replace || (find(st.url) && find(url))) return { op: 'replace', idx: st.idx };
  if (st.idx > 0 && stack[st.idx - 1] === url) return { op: 'back', idx: st.idx - 1 };
  return { op: 'push', idx: st.idx + 1 };
}
let navStack = (() => { try { return JSON.parse(sessionStorage.getItem('sd.nav') || '[]'); } catch { return []; } })();
let navApplying = false, navReplace = false, navBacking = false, pendingRoute = null;
function routeNow() {
  if (reviewMode) return rvPr ? { view: 'review', dir: rvDir || '', pr: rvPr } : { view: 'review', dir: rvDir || '' };
  const v = mosaicMode ? 'mosaic' : launchMode ? 'launcher' : deployMode ? 'deploys' : wtMode ? 'worktrees' : hostsMode ? 'hosts' : chatsMode ? 'chats' : boardMode ? 'board' : newMode ? 'new' : bcMode ? 'bc' : findMode ? 'find' : null;
  return v ? { view: v, q: v === 'find' ? findQ : '' } : { sel: selected || '' };
}
function syncRoute() {
  if (navApplying || navBacking || pendingRoute) return;   // écran en cours d'ouverture / recul en vol / adresse d'arrivée pas encore appliquée
  const url = routeUrl(routeNow()), s = navStep(history.state, navStack, url, navReplace); navReplace = false;
  if (s.op === 'none') return;
  if (s.op === 'back') { navBacking = true; history.back(); return; }   // le popstate trouve l'écran déjà affiché
  if (s.op === 'push') navStack.length = s.idx;
  navStack[s.idx] = url; try { sessionStorage.setItem('sd.nav', JSON.stringify(navStack)); } catch {}
  history[s.op === 'push' ? 'pushState' : 'replaceState']({ sd: 1, idx: s.idx, url }, '', location.pathname + url);
}
function applyRoute(r) {
  navApplying = true;
  try {
    if (r.view === 'launcher') openLauncher(); else if (r.view === 'deploys') openDeploys(); else if (r.view === 'worktrees') openWorktrees(); else if (r.view === 'hosts') openHosts(); else if (r.view === 'chats') openChats(); else if (r.view === 'board') openBoard();
    else if (r.view === 'new') openNew(); else if (r.view === 'bc') openBc(); else if (r.view === 'mosaic') openMosaic(); else if (r.view === 'review') openReview(r.dir, undefined, false, r.pr);
    else if (r.view === 'find') { $('q').value = r.q; renderList(); if (r.q) runFind(r.q); }
    else select(r.sel || null);
  } finally { navApplying = false; }
  navReplace = true; syncRoute();   // écran indisponible (module coupé) : l'adresse reprend celui réellement affiché
}
addEventListener('popstate', e => {
  const ours = navBacking; navBacking = false;
  // Recul demandé par la page (retour à l'écran d'avant) : l'écran affiché fait foi — il a pu changer entre-temps
  // (openRun ferme le lanceur PUIS ouvre le run) ; on ne le défait pas, on corrige l'adresse.
  if (ours) { navReplace = true; syncRoute(); return; }
  const r = e.state && e.state.sd ? routeParse(e.state.url) : routeParse(location.search);
  if (routeUrl(routeNow()) !== routeUrl(r)) applyRoute(r);
});

function select(key, scroll) {
  clearTimeout(recentTimer);
  if (key) recentTimer = setTimeout(() => { if (selected === key) { touchRecent(key); renderList(); } }, 1500);
  selected = key; lastScreen = null; mosaicBack = false; newMode = false; findMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false;
  setPane(!!key);
  key ? sessionStorage.setItem('cc.sel', key) : sessionStorage.removeItem('cc.sel');
  renderList(); renderDetail(true);
  if (scroll) { const r = document.querySelector('.row-s.sel'); if (r) r.scrollIntoView({ block:'nearest' }); }
  const it = key && byKey(key);
  if (it && (it.state === 'done' || it.state === 'ask')) post(sx(it, '/api/ack?id=' + it.sessionId)).catch(() => {});
  refreshScreen();
}

// Ouverte hors du poste (tailscale serve) : LECTURE SEULE — le serveur refuse toute action (403), la page masque les commandes.
// Le serveur dit s'il accepte l'écriture (/api/whoami) : à distance, seulement pour le propriétaire du poste sur Tailscale.
// En attendant sa réponse — ou s'il refuse — la page reste en lecture seule.
const REMOTE = !!remoteHost(location.hostname);
let canWrite = !REMOTE;
function whoami() {
  fetch('/api/whoami', { cache:'no-store' }).then(r => r.json()).then(w => { const was = canWrite; canWrite = !!w.write; document.body.classList.toggle('ro', !canWrite); if (canWrite && !was) say(T('écriture autorisée à distance (' + w.login + ')', 'remote writing allowed (' + w.login + ')')); renderDetail(true); }).catch(() => {});
}
if (REMOTE) { document.body.classList.add('ro', 'remote'); whoami(); }
// ───────────── Configuration du poste (config.json), éditée depuis le poste seulement ─────────────
// Le texte est vérifié par le serveur (JSON, schéma, clés protégées) avant d'être enregistré tel que tapé ; les clés
// qui font exécuter un programme restent à changer dans le fichier. Enregistré : appliqué tout de suite, sauf ce qui
// attend un redémarrage (dit dans le compte rendu).
let cfgBase = null;
async function openCfg() {
  if (REMOTE) return;
  const d = $('cfgdlg'), out = $('cfgout');
  let r;
  try { r = await (await fetch('/api/config', { cache:'no-store' })).json(); } catch { say(T('configuration illisible', 'configuration unreadable')); return; }
  if (!r || typeof r.text !== 'string') { say((r && r.error) || T('configuration illisible', 'configuration unreadable')); return; }
  cfgBase = r.base; cfgSetText(r.text);
  $('cfgfile').textContent = r.file + (r.exists ? '' : T(' (absent : il sera créé)', ' (missing: it will be created)'));
  $('cfgprot').textContent = T('Non modifiables ici, à changer dans le fichier : ', 'Not editable here, change them in the file: ') + (r.protected || []).join(', ');
  $('cfgsave').disabled = !r.writable; $('cfgsave').title = r.writable ? '' : T('serveur en lecture seule', 'read-only server');
  out.textContent = ''; out.className = 'cfgout';
  if (!d.open) d.showModal();
  $('cfgtext').focus();
  void cfgMount();
}
// ÉDITEUR : Monaco (page/vendor/monaco, copié par server/scripts/vendor-monaco.mjs), chargé à la première ouverture
// seulement — 5 Mo que la page n'a pas à lire tant qu'on ne touche pas à la configuration. Le textarea reste ce qui
// s'affiche en attendant, et le repli si l'éditeur ne se charge pas. Le schéma servi par le serveur donne, pendant la
// frappe, les clés proposées, leur description au survol et les écarts soulignés ; « Vérifier » reste le contrôle
// qui fait foi (clés protégées, ce qui change).
let cfgEd = null, cfgEdLoad = null;
function cfgText() { return cfgEd ? cfgEd.getValue() : $('cfgtext').value; }
function cfgSetText(t) { $('cfgtext').value = t; if (cfgEd) cfgEd.setValue(t); }
function cfgDark() { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; }
// Schémas donnés à l'éditeur (PUR, testé) : celui du serveur pour tout texte, et le même sous l'adresse que le fichier
// cite dans « $schema » quand elle diffère (autre port) — l'éditeur n'a ainsi jamais d'adresse à aller lire.
function cfgSchemas(schema, own, text) {
  const L = [{ uri: own, fileMatch: ['*'], schema }];
  let cited = null; try { cited = JSON.parse(text).$schema; } catch { /* texte en cours de frappe */ }
  if (typeof cited === 'string' && cited && cited !== own) L.push({ uri: cited, schema });
  return L;
}
function cfgMonaco() {
  cfgEdLoad ??= new Promise((done) => {
    const fail = () => done(null);
    const script = (src, then) => { const s = document.createElement('script'); s.src = src; s.onload = then; s.onerror = fail; document.head.append(s); };
    const start = () => {
      try {
        window.require.config({ paths: { vs: '/vendor/monaco/vs' } });
        window.require(['vs/editor/editor.main'], () => done(window.monaco || null), fail);
      } catch { fail(); }
    };
    // Libellés français : un script ordinaire, lu avant l'éditeur. Demandé au chargeur (réglage « vs/nls »), ce
    // fichier ne se déclare pas et l'éditeur l'attendrait sans fin.
    script('/vendor/monaco/vs/loader.js', () => { if (LANG === 'fr') script('/vendor/monaco/vs/nls/lang/fr.js', start); else start(); });
  });
  return cfgEdLoad;
}
async function cfgMount() {
  const m = await cfgMonaco(); if (!m) return;
  let schema = null; try { schema = await (await fetch('/config.schema.json', { cache:'no-store' })).json(); } catch { /* éditeur sans schéma */ }
  try {
    if (schema) m.languages.json.jsonDefaults.setDiagnosticsOptions({ validate: true, enableSchemaRequest: false, schemas: cfgSchemas(schema, location.origin + '/config.schema.json', $('cfgtext').value) });
    m.editor.setTheme(cfgDark() ? 'vs-dark' : 'vs');
    if (!cfgEd) {
      const box = $('cfged'); box.hidden = false;
      cfgEd = m.editor.create(box, { value: $('cfgtext').value, language: 'json', automaticLayout: true, minimap: { enabled: false }, tabSize: 2, insertSpaces: true, detectIndentation: false, fontSize: 12, scrollBeyondLastLine: false, formatOnPaste: false });
      $('cfgtext').hidden = true;
      cfgEd.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => { if (!$('cfgsave').disabled) void cfgSend('save'); });
    }
    cfgEd.focus();
  } catch { if (!cfgEd) { $('cfged').hidden = true; $('cfgtext').hidden = false; } }
}
// Compte rendu d'une vérification ou d'un enregistrement (rendu PUR à partir de la réponse du serveur : testé).
function cfgLines(r, kind) {
  const L = [];
  if (!r) return [['bad', T('pas de réponse du serveur', 'no answer from the server')]];
  if (r.conflict) L.push(['bad', T('Le fichier a changé depuis son ouverture : rouvrir pour repartir de sa version actuelle (rien n’a été écrit).', 'The file changed since it was opened: reopen it to start from its current version (nothing was written).')]);
  if (r.error) { L.push(['bad', T('JSON illisible : ', 'Unreadable JSON: ') + r.error]); return L; }
  if (Array.isArray(r.protectedChanged) && r.protectedChanged.length) L.push(['bad', T('Clés protégées modifiées (à changer dans le fichier) : ', 'Protected keys changed (change them in the file): ') + r.protectedChanged.join(', ')]);
  if (Array.isArray(r.problems)) for (const p of r.problems) L.push(['bad', p]);
  const ch = Array.isArray(r.changed) ? r.changed : [];
  if (r.saved) {
    L.push(['ok', T('Enregistré', 'Saved') + (r.backup ? T(' — version précédente : ', ' — previous version: ') + r.backup : '') + '.']);
    if (Array.isArray(r.restart) && r.restart.length) L.push(['warn', T('Au prochain démarrage du serveur : ', 'At the next server start: ') + r.restart.join(', ')]);
    else L.push(['ok', T('Appliqué tout de suite.', 'Applied at once.')]);
  } else if (r.ok && kind === 'check') L.push(['ok', ch.length ? T('Conforme. ', 'Valid. ') : T('Conforme, rien de modifié.', 'Valid, nothing changed.')]);
  if (ch.length && !r.conflict) L.push(['', T('Modifié : ', 'Changed: ') + ch.join(', ')]);
  return L;
}
async function cfgSend(kind) {
  const out = $('cfgout'), text = cfgText();
  const body = JSON.stringify(kind === 'save' ? { text, base: cfgBase } : { text });
  let r = null;
  try { r = await (await fetch('/api/config/' + kind, { method:'POST', headers:{ 'content-type':'application/json' }, body })).json(); } catch { r = null; }
  out.textContent = '';
  for (const [cls, t] of cfgLines(r, kind)) { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = t; out.appendChild(d); }
  if (r && r.saved && typeof r.text === 'string') { cfgBase = r.base; if (r.text !== text) cfgSetText(r.text); say(T('configuration enregistrée', 'configuration saved')); }
}
async function post(path) {
  if (!canWrite) return { error: T('lecture seule à distance', 'read-only remotely'), code: 4 };
  if (link.down) return { error: T('serveur injoignable — reconnexion en cours', 'server unreachable — reconnecting'), code: 5 };
  const r = await fetch(path, { method:'POST' }); return r.json();
}
async function openTab(it) {
  if (!it || it.kind !== 'open') return;                 // l'onglet d'un autre poste ne s'affiche pas d'ici
  say(T('ouverture de « ' + label(it) + ' »…', 'opening "' + label(it) + '"…'));
  try { const r = await post('/api/focus?pid=' + it.pid);
    if (r.code === 0) { noTab.delete(it.key); say(T('onglet affiché', 'tab shown')); }
    else { noTab.add(it.key); say(r.code === 3 ? T('onglet introuvable — tu peux la relancer dans un nouvel onglet', 'tab not found — you can restart it in a new tab') : T('console de la session inaccessible — tu peux la relancer dans un nouvel onglet', 'session console unreachable — you can restart it in a new tab')); renderDetail(); } }
  catch { say(T('échec de la demande', 'request failed')); }
}
const noTab = new Set();     // sessions dont l'onglet n'a pas pu être affiché : on propose la relance
async function relaunch(it) {
  if (!it || it.kind !== 'open') return;
  // Sans confirmation : rien ne se perd (session inactive, invite vide exigées par le serveur ; conversation reprise).
  say(T('relance de « ' + label(it) + ' »…', 'restarting "' + label(it) + '"…'));
  relaunching = { key: it.key, until: Date.now() + 90000, at: Date.now() };
  try { const r = await post('/api/relaunch?pid=' + it.pid);
    if (r.error) { relaunching = null; say(T('non relancée : ', 'not restarted: ') + r.error); } else { noTab.delete(it.key); say(T('relancée dans un nouvel onglet — elle réapparaît dans quelques secondes', 'restarted in a new tab — it reappears in a few seconds')); } }
  catch { relaunching = null; say(T('échec de la demande', 'request failed')); }
  tick();
}
// Interrompre : sans confirmation, rien ne se perd (le serveur ne tape Échap que si l'écran montre le tour en cours).
async function interrupt(it) {
  if (!it || it.kind !== 'open') return;
  try { const r = await post('/api/interrupt?pid=' + it.pid);
    say(r.error ? T('non interrompue : ', 'not interrupted: ') + r.error : T('tour interrompu — « ' + label(it) + ' » attend ton message', 'turn interrupted — "' + label(it) + '" waits for your message')); }
  catch { say(T('échec de la demande', 'request failed')); }
  tick(); refreshScreen();
}
// Entre la fermeture et la réapparition dans le nouvel onglet, la session n'est dans aucune liste pendant quelques
// secondes : la sélection est gardée, pour que son détail revienne tout seul au lieu de la chercher dans la liste.
let relaunching = null;
const awaitingRelaunch = key => !!relaunching && relaunching.key === key && Date.now() < relaunching.until;
async function closeSession(it) {
  if (!it || it.kind !== 'open') return;
  if (!await ask(T('Fermer « ' + label(it) + ' » ?\n\nLa conversation est conservée : elle passe dans « Fermées, reprenables ». L’onglet du terminal reste ouvert sur une invite PowerShell.', 'Close "' + label(it) + '"?\n\nThe conversation is kept: it moves to "Closed, reopenable". The terminal tab stays open on a PowerShell prompt.'), T('Fermer', 'Close'))) return;
  say(T('fermeture de « ' + label(it) + ' »…', 'closing "' + label(it) + '"…'));
  try {
    let r = await post('/api/close?pid=' + it.pid);
    if (r.needForce && r.jobs) {
      if (!await ask(T(r.error + '.\n\n' + schedList(it) + '\n\nFermer quand même ? Elle ne s’exécutera pas.', r.error + '.\n\n' + schedList(it) + '\n\nClose anyway? It will not run.'), T('Fermer quand même', 'Close anyway'))) { say(T('fermeture annulée', 'close cancelled')); return; }
      r = await post('/api/close?pid=' + it.pid + '&force=1');
    } else if (r.needForce) {
      if (!await ask(T(r.error + '.\n\nL’arrêter de force ? Le travail en cours dans ce tour sera perdu ; la conversation reste reprenable.', r.error + '.\n\nForce it to stop? The work in progress in this turn will be lost; the conversation stays reopenable.'), T('Arrêter de force', 'Force stop'), true)) { say(T('fermeture annulée', 'close cancelled')); return; }
      r = await post('/api/close?pid=' + it.pid + '&force=1');
    }
    say(r.error ? T('non fermée : ', 'not closed: ') + r.error : T((r.forced ? 'session arrêtée' : 'session fermée') + ' — reprenable depuis « Fermées »', (r.forced ? 'session stopped' : 'session closed') + ' — reopenable from "Closed"'));
  } catch { say(T('échec de la demande', 'request failed')); }
  tick(); loadClosed();
}
// Masquer des sessions FERMÉES : elles sortent de la liste, des consultées et des compteurs ; la recherche les retrouve.
let hiddenSet = new Set();
async function setHidden(list, on) {
  list = list.filter(it => it && it.kind === 'closed'); if (!list.length) return;
  if (on && list.length > 1 && !await ask(T('Masquer ' + list.length + ' sessions fermées ?\n\nElles restent trouvables par la recherche et peuvent être ré-affichées ; les transcripts ne sont pas touchés.', 'Hide ' + list.length + ' closed sessions?\n\nThey can still be found by search and shown again; the transcripts are not touched.'), T('Masquer', 'Hide'))) return;
  for (const it of list) on ? hiddenSet.add(it.key) : hiddenSet.delete(it.key);
  if (on && list.some(it => it.key === selected)) select(null); else { renderList(); renderDetail(true); }
  try {
    await fetch('/api/hide', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ ids: list.map(it => it.key), on }) });
    say(on ? T((list.length > 1 ? list.length + ' sessions masquées' : 'session masquée') + ' — retrouvable par la recherche', (list.length > 1 ? list.length + ' sessions hidden' : 'session hidden') + ' — findable by search') : T('session ré-affichée', 'session shown again'));
  } catch { say(T('échec de la demande', 'request failed')); }
  tick();
}
// ── PASSATION DE CONTEXTE (handoff.ts) : le serveur fait écrire une note, ouvre la session neuve, ferme l'ancienne.
async function handoff(it) {
  if (!it || it.kind !== 'open') return;
  if (!await ask(T('Passer la main à une session neuve ?\n\n1. « ' + label(it) + ' » écrit une note de passation avec le skill /handoff.\n2. Une session neuve s’ouvre dans le même dossier et reprend à partir de cette note.\n3. Celle-ci se ferme ; sa conversation reste reprenable depuis « Fermées ».',
    'Hand over to a fresh session?\n\n1. "' + label(it) + '" writes a handoff note with the /handoff skill.\n2. A fresh session opens in the same folder and picks up from that note.\n3. This one closes; its conversation stays reopenable from "Closed".'), T('Passer la main', 'Hand over'))) return;
  say(T('passation de « ' + label(it) + ' »…', 'handing over "' + label(it) + '"…'));
  try { const r = await post('/api/handoff?pid=' + it.pid); say(r.error ? T('passation non lancée : ', 'handoff not started: ') + r.error : T('passation lancée — la session écrit sa note', 'handoff started — the session is writing its note')); }
  catch { say(T('échec de la demande', 'request failed')); }
  tick();
}
async function toggleHandoffAuto(it) {
  if (!it || !it.sessionId) return;
  const on = !handoffOf(it.sessionId, data.handoffs).auto, h = data.handoffs || (data.handoffs = { auto: [], jobs: [] }), a = new Set(h.auto || []);
  if (on) a.add(it.sessionId); else a.delete(it.sessionId);
  h.auto = [...a]; renderDetail();
  try { await post('/api/handoff-auto?id=' + it.sessionId + '&on=' + (on ? 1 : 0));
    say(on ? T('passation automatique : dès ' + ktok(ctxLevels().alert) + ' de contexte, quand la session est au repos', 'auto handoff: from ' + ktok(ctxLevels().alert) + ' of context, once the session is idle') : T('passation automatique coupée', 'auto handoff off')); }
  catch { say(T('échec de la demande', 'request failed')); }
}
const HANDOFF_STAGE = { writing: ['la session écrit sa note de passation…', 'the session is writing its handoff note…'], starting: ['note écrite ; ouverture de la session neuve…', 'note written; opening the fresh session…'], closing: ['session neuve ouverte ; fermeture de celle-ci…', 'fresh session open; closing this one…'] };
// Bandeau du détail : d'où vient la session, où en est sa passation, et au rouge, le geste à faire.
function handoffBlock(it) {
  const h = handoffOf(it.sessionId, hostOf(it, data).handoffs), box = el('div', 'handoff');
  const go = (sid, text) => { const a = el('a', null, text); a.href = '#'; a.onclick = e => { e.preventDefault(); if (byKey(sid)) select(sid, true); else say(T('session pas encore dans la liste', 'session not in the list yet')); }; return a; };
  const line = (cls, ...parts) => { const l = el('div', 'hl ' + cls); l.append(...parts); box.append(l); return l; };
  const when = at => new Date(at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  if (h.in) line('in', T('↩ Reprise de ', '↩ Takes over from '), go(h.in.from, '« ' + (h.in.title || h.in.from.slice(0, 8)) + ' »'),
    T(' — passation ' + (h.in.auto ? 'automatique ' : '') + (h.in.tokens ? 'à ' + ktok(h.in.tokens) + ' ' : '') + 'le ' + when(h.in.at), ' — ' + (h.in.auto ? 'automatic ' : '') + 'handoff ' + (h.in.tokens ? 'at ' + ktok(h.in.tokens) + ' ' : '') + 'on ' + when(h.in.at)));
  const o = h.out, running = !!o && !!HANDOFF_STAGE[o.stage];
  if (running) line('run', T('⇢ Passation en cours : ', '⇢ Handoff running: ') + T(HANDOFF_STAGE[o.stage][0], HANDOFF_STAGE[o.stage][1]));
  else if (o && o.stage === 'done') line('done', T('⇢ Suite dans une session neuve : ', '⇢ Continued in a fresh session: '), go(o.to, T('l’afficher', 'show it')), o.note ? ' — ' + o.note : '');
  else if (o && o.stage === 'failed') line('bad', T('✕ Passation ratée : ', '✕ Handoff failed: ') + (o.note || '?') + (o.auto ? T(' — pas de nouvel essai automatique ; « Passer la main » la relance', ' — no automatic retry; "Hand over" tries again') : ''));
  const lv = ctxLevels();
  if (h.auto && isLive(it) && !running && !handoffOffer(it)) line('auto', T('⟳ Passation automatique au-delà de ' + ktok(lv.alert) + ' de contexte', '⟳ Automatic handoff past ' + ktok(lv.alert) + ' of context'));
  return box.childNodes.length ? box : null;
}
// ── TRANSFERT À UN COLLÈGUE (module « team », team.ts) : la session écrit une note, le serveur l'envoie au poste du
// collègue ; de l'autre côté, le transfert attend dans la boîte de réception jusqu'à ce qu'il soit accepté ou écarté.
const teamOn = () => !!(data && data.team && data.team.members && data.team.members.length);
// Boîte de dialogue à contenu libre (même cadre que ask) : `build(d, end)` la remplit ; rend ce que `end` reçoit.
function formDialog(cls, build) {
  return new Promise(resolve => {
    const d = el('dialog', 'askdlg ' + cls);
    let done = false;
    const end = v => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v); };
    d.addEventListener('cancel', e => { e.preventDefault(); end(null); });
    d.addEventListener('close', () => end(null));
    d.addEventListener('click', e => { if (e.target === d) end(null); });
    d.addEventListener('keydown', e => e.stopPropagation());
    build(d, end);
    document.body.append(d); d.showModal();
  });
}
async function postJson(path, body) {
  if (!canWrite) return { error: T('lecture seule à distance', 'read-only remotely') };
  if (link.down) return { error: T('serveur injoignable — reconnexion en cours', 'server unreachable — reconnecting') };
  return (await fetch(path, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) })).json();
}
async function transfer(it) {
  if (!canWrite) return say(T('lecture seule à distance', 'read-only remotely'));
  const members = data.team.members;
  const choice = await formDialog('teamdlg', (d, end) => {
    d.append(el('div', 'askq', T('Transférer « ' + label(it) + ' » à un collègue', 'Hand "' + label(it) + '" over to a colleague')));
    d.append(el('div', 'askbody', T('La session écrit une note de passation (skill /handoff) pour quelqu’un qui n’a pas ce poste. Le serveur l’envoie ensuite au poste du collègue, avec le dépôt, la branche et le commit. Cette session reste ouverte.',
      'The session writes a handoff note (/handoff skill) for someone who does not have this machine. The server then sends it to the colleague’s machine, with the repository, branch and commit. This session stays open.')));
    const sel = el('select'); for (const m of members) { const o = el('option', null, m.name + '  ·  ' + m.machine); o.value = m.name; sel.append(o); }
    const msg = el('textarea'); msg.rows = 3; msg.maxLength = 2000; msg.placeholder = T('Un mot pour ton collègue (facultatif)', 'A word for your colleague (optional)');
    const hist = el('label', 'teamhist'), hx = el('input'); hx.type = 'checkbox';
    try { hx.checked = localStorage.getItem('sd.teamHistory') !== '0'; } catch { hx.checked = true; }
    hist.append(hx, T(' Joindre la conversation complète', ' Attach the full conversation'));
    hist.title = T('Le collègue pourra la relire, ou la reprendre en entier au lieu de repartir de la note. Elle contient TOUT ce que la session a lu et écrit : sorties de commandes, contenus de fichiers, chemins. Décoché : seule la note part.',
      'The colleague can read it, or resume it whole instead of starting from the note. It holds EVERYTHING the session read and wrote: command output, file contents, paths. Unticked: only the note is sent.');
    const no = el('button', '', T('Annuler', 'Cancel')), yes = el('button', 'primary', T('Transférer', 'Hand over'));
    no.onclick = () => end(null);
    yes.onclick = () => { try { localStorage.setItem('sd.teamHistory', hx.checked ? '1' : '0'); } catch { /* choix non retenu */ } end({ to: sel.value, message: msg.value, history: hx.checked }); };
    const btns = el('div', 'askbtns'); btns.append(no, yes); d.append(sel, msg, hist, btns);
    setTimeout(() => sel.focus(), 0);
  });
  if (!choice) return;
  try {
    let r = await postJson('/api/team/send?pid=' + it.pid, choice);
    if (r.error && r.forceable && await ask(T('Transférer quand même ?\n\n' + r.error + '. Le transfert le signalera, mais ce travail ne sera pas dans le dépôt.', 'Hand over anyway?\n\n' + r.error + '. The transfer will say so, but that work will not be in the repository.'), T('Transférer quand même', 'Hand over anyway')))
      r = await postJson('/api/team/send?pid=' + it.pid, { ...choice, force: true });
    say(r.error ? T('transfert non lancé : ', 'transfer not started: ') + r.error : T('transfert lancé — la session écrit sa note pour ' + choice.to, 'transfer started — the session is writing its note for ' + choice.to));
  } catch { say(T('échec de la demande', 'request failed')); }
  tick();
}
const TEAM_STAGE = { writing: ['la session écrit sa note…', 'the session is writing its note…'], sending: ['note écrite ; envoi au poste du collègue…', 'note written; sending to the colleague’s machine…'] };
// Bandeau du détail : le transfert parti de cette session, ou celui dont elle est née.
function teamBlock(it) {
  const t = teamOf(it.sessionId, data.team), box = el('div', 'handoff');
  const line = (cls, text) => box.append(el('div', 'hl ' + cls, text));
  const when = at => new Date(at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  if (t.in) line('in', T('📨 Sujet transféré par ' + t.in.from + ' le ' + when(t.in.receivedAt), '📨 Subject handed over by ' + t.in.from + ' on ' + when(t.in.receivedAt)) + (teamWhere(t.in) ? ' — ' + teamWhere(t.in) : ''));
  const o = t.out;
  if (o && TEAM_STAGE[o.stage]) line('run', T('📨 Transfert à ' + o.to + ' en cours : ', '📨 Transfer to ' + o.to + ' running: ') + T(TEAM_STAGE[o.stage][0], TEAM_STAGE[o.stage][1]));
  else if (o && o.stage === 'sent') line(o.note ? 'bad' : 'done', T('📨 Transféré à ' + o.to + ' le ' + when(o.stageAt) + ' — ', '📨 Handed over to ' + o.to + ' on ' + when(o.stageAt) + ' — ') + (o.note || (o.history ? T('note et conversation dans sa boîte de réception', 'note and conversation in their inbox') : T('dans sa boîte de réception', 'in their inbox'))));
  else if (o && o.stage === 'failed') line('bad', T('✕ Transfert à ' + o.to + ' raté : ', '✕ Transfer to ' + o.to + ' failed: ') + (o.note || '?'));
  return box.childNodes.length ? box : null;
}
// Transfert reçu : bandeau en tête de liste tant qu'il n'est ni accepté ni écarté.
function teamBanner(i) {
  const b = el('div', 'rbanner teamin'), head = el('div', 'lh', T('📨 ' + i.from + ' te transfère un sujet', '📨 ' + i.from + ' hands a subject over to you'));
  b.append(head, el('div', 'ld', i.title || T('(sans titre)', '(untitled)')));
  if (teamWhere(i)) b.append(el('div', 'ld lp', teamWhere(i)));
  b.title = T('Lire la note, puis accepter ou écarter', 'Read the note, then accept or dismiss');
  b.onclick = () => openTransfer(i.id);
  return b;
}
async function openTransfer(id) {
  let it = null, folders = [];
  try { it = await (await fetch('/api/team/item?id=' + encodeURIComponent(id), { cache:'no-store' })).json(); } catch { /* dit plus bas */ }
  if (!it || !it.id) return say(T('transfert introuvable', 'transfer not found'));
  try { folders = (await (await fetch('/api/folders', { cache:'no-store' })).json()).folders || []; } catch { /* aucun dossier proposé */ }
  const local = canWrite && !REMOTE;
  const r = await formDialog('teamdlg wide', (d, end) => {
    d.append(el('div', 'askq', T(it.from + ' te transfère : ', it.from + ' hands over: ') + (it.title || T('(sans titre)', '(untitled)'))));
    const facts = [teamWhere(it), T('reçu le ', 'received on ') + new Date(it.receivedAt).toLocaleString(LOCALE)].filter(Boolean).join('  ·  ');
    d.append(el('div', 'askbody', facts));
    if (it.ahead || it.dirty) d.append(el('div', 'teamwarn', T('⚠ À l’envoi, ' + it.ahead + ' commit(s) n’étaient pas poussés et ' + it.dirty + ' fichier(s) pas commités sur son poste : ce travail n’est pas dans le dépôt.', '⚠ When sent, ' + it.ahead + ' commit(s) were not pushed and ' + it.dirty + ' file(s) not committed on their machine: that work is not in the repository.')));
    if (it.message) d.append(el('div', 'teammsg', '« ' + it.message + ' »'));
    const hs = teamHistory(it);
    if (hs !== 'none') d.append(el('div', 'askbody', hs === 'ready' ? T('Conversation complète jointe (' + (it.historyBytes / 1048576).toFixed(1) + ' Mo) : à l’acceptation, elle est rangée dans tes sessions fermées, où tu peux la relire.', 'Full conversation attached (' + (it.historyBytes / 1048576).toFixed(1) + ' MB): on accepting, it is filed in your closed sessions, where you can read it.') : T('Conversation complète annoncée, pas encore arrivée — rouvre ce transfert dans un instant.', 'Full conversation announced, not here yet — open this transfer again in a moment.')));
    d.append(el('pre', 'teamnote', it.note));
    const sel = el('select'); for (const f of folders) { const o = el('option', null, short(f.path) || f.path); o.value = f.path; sel.append(o); }
    sel.title = T('Dossier où ouvrir la session : ton checkout de ce dépôt', 'Folder to open the session in: your checkout of this repository');
    const close = el('button', '', T('Fermer', 'Close')), no = el('button', '', T('Écarter', 'Dismiss')), yes = el('button', 'primary', T('Accepter : reprendre sur la note', 'Accept: resume from the note'));
    const whole = el('button', '', T('Accepter : reprendre la conversation', 'Accept: resume the conversation'));
    whole.title = T('La session s’ouvre avec TOUTE la conversation de ' + it.from + ' (claude --resume … --fork-session), au lieu de repartir de sa note. Contexte plus lourd ; si Claude Code refuse la conversation d’un autre compte, accepte sur la note.', 'The session opens with ' + it.from + '’s WHOLE conversation (claude --resume … --fork-session), instead of starting from their note. Heavier context; if Claude Code refuses another account’s conversation, accept from the note.');
    close.onclick = () => end(null); no.onclick = () => end({ dismiss: true }); yes.onclick = () => end({ cwd: sel.value }); whole.onclick = () => end({ cwd: sel.value, full: true });
    no.disabled = !canWrite; yes.disabled = whole.disabled = !local || !folders.length;
    if (!local) yes.title = T('Accepter ouvre une session : sur le poste seulement', 'Accepting opens a session: on the machine only');
    else if (!folders.length) yes.title = T('Aucun dossier proposé (newSession.folders)', 'No folder offered (newSession.folders)');
    const btns = el('div', 'askbtns'); btns.append(close, no); if (hs === 'ready') btns.append(whole); btns.append(yes);
    if (it.state === 'new') d.append(sel, btns); else { const b = el('div', 'askbtns'); b.append(close); d.append(b); }
  });
  if (!r) return;
  try {
    if (r.dismiss) { await postJson('/api/team/dismiss', { id }); say(T('transfert écarté', 'transfer dismissed')); }
    else {
      const a = await postJson('/api/team/accept', { id, cwd: r.cwd, full: !!r.full });
      say(a.error ? T('transfert non accepté : ', 'transfer not accepted: ') + a.error : r.full ? T('session ouverte sur la conversation de ' + it.from, 'session opened on ' + it.from + '’s conversation') : T('session ouverte sur la note de ' + it.from, 'session opened on ' + it.from + '’s note'));
    }
  } catch { say(T('échec de la demande', 'request failed')); }
  tick();
}
// Au rouge, la passation se propose discrètement à côté de la jauge de la ligne d'état (pas de bandeau) : un petit
// bouton et sa case « auto » ; l'explication est dans l'infobulle.
const handoffOffer = it => { const o = handoffOf(it.sessionId, data.handoffs).out; return !it.headless && it.kind === 'open' && !(o && (HANDOFF_STAGE[o.stage] || o.stage === 'done')) && ctxLevel(it.tokens, ctxLevels()) === 'alert'; };
function handoffInline(it) {
  if (!handoffOffer(it)) return null;
  const lv = ctxLevels(), box = el('span', 'hinline');
  const b = el('button', 'hbtn', T('⇢ passer la main', '⇢ hand over'));
  b.title = T('Contexte de ' + ktok(it.tokens) + ', au-delà du seuil de ' + ktok(lv.alert) + ' : le modèle perd plus facilement le fil. Passer la main à une session neuve.', 'Context of ' + ktok(it.tokens) + ', past the ' + ktok(lv.alert) + ' threshold: the model loses track more easily. Hand over to a fresh session.');
  b.disabled = !canWrite || it.status !== 'idle';
  if (b.disabled) b.title += '\n' + (canWrite ? T('Possible seulement quand la session est inactive.', 'Only possible when the session is idle.') : T('Lecture seule à distance.', 'Read-only remotely.'));
  b.onclick = () => handoff(byKey(it.key) || it);
  const cb = el('label', 'hauto'), x = el('input'); x.type = 'checkbox'; x.checked = handoffOf(it.sessionId, data.handoffs).auto; x.disabled = !canWrite; x.onchange = () => toggleHandoffAuto(byKey(it.key) || it);
  cb.title = T('Passer la main automatiquement, dès que la session est au repos', 'Hand over automatically, once the session is idle');
  cb.append(x, T(' auto', ' auto')); box.append(b, cb);
  return box;
}
async function toggleFav(it) {
  const on = !favs.has(it.key); on ? favs.add(it.key) : favs.delete(it.key);
  renderList(); renderDetail();
  try { await post('/api/fav?id=' + it.sessionId + '&on=' + (on ? 1 : 0)); say(on ? T('ajoutée aux favoris', 'added to favourites') : T('retirée des favoris', 'removed from favourites')); } catch { say(T('échec de la demande', 'request failed')); }
}
// ── Pièces jointes : glisser-déposer n'importe où sur la page, coller une capture (Ctrl+V), bouton « Joindre » (téléphone).
// Le fichier part au serveur dès qu'il est déposé (/api/upload, écrit sous ~/.claude/uploads) ; le message envoyé porte
// son CHEMIN (« Capture : "C:\…\x.png" »), que Claude Code lit avec son outil Read. Une seule zone visible à la fois
// (réponse à une session, premier message d'une nouvelle session, message groupé) : c'est elle qui reçoit. ──
const ATT_MAX = 20 * 1024 * 1024, ATT_ACCEPT = 'image/*,.pdf,.txt,.log,.csv,.json,.md,.eml,.msg,.docx,.xlsx';
const attachSets = {};                                   // zone ('reply:<clé>', 'new', 'bc') -> pièces, survit aux re-rendus
const attList = key => attachSets[key] || (attachSets[key] = []);
const attBusy = key => attList(key).some(a => !a.path);
// Texte envoyé : le message, puis un libellé + chemin entre guillemets par pièce (une seule ligne : l'envoi la tape telle quelle).
// Zones de saisie de prompt : textarea de 4 lignes au moins, qui grandit avec le texte (jusqu'à ~12 lignes, puis défile).
// ── Brouillon de réponse : gardé PAR SESSION dans l'onglet (sessionStorage). Il survit au passage à une autre
// session, au re-rendu du détail et au rechargement de la page (nouvelle version déployée, reconnexion) ; il est
// effacé à l'envoi réussi. Calcul pur (testé) sur un stockage passé en argument. ──
function draftSave(store, key, text) {
  try { if (text && text.trim()) store.setItem('cc.draft.' + key, text); else store.removeItem('cc.draft.' + key); } catch { /* stockage plein ou refusé : tant pis */ }
}
function draftLoad(store, key) {
  try { return store.getItem('cc.draft.' + key) || ''; } catch { return ''; }
}
function keepDraft() { const t = $('sendtext'); if (t && t.dataset.key) draftSave(sessionStorage, t.dataset.key, t.value); }
// Brouillons gardés dans un stockage → [[clé de session, texte]…]. PURE (testée) : sert à les redire à une fenêtre qui s'ouvre.
function draftEntries(store) {
  const out = [];
  try { for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith('cc.draft.')) { const v = store.getItem(k); if (v && v.trim()) out.push([k.slice(9), v]); } } } catch { /* stockage refusé */ }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
addEventListener('pagehide', keepDraft);
function growArea(t) { if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 300) + 'px'; }
function promptArea(id, rows = 4) {
  const t = el('textarea', 'parea'); t.id = id; t.rows = rows; t.autocomplete = 'off'; t.spellcheck = true;
  t.addEventListener('input', () => growArea(t)); t.addEventListener('keydown', lineKeys); return t;
}
// ── Édition de ligne dans les zones de saisie (comme le terminal de Claude Code) ──
// Ctrl+K coupe jusqu'à la fin de la ligne, Ctrl+U jusqu'au début, Ctrl+Y recolle le dernier texte coupé,
// Ctrl+E va en fin de ligne, Alt+B / Alt+F reculent / avancent d'un mot, Ctrl+_ annule.
// Ctrl+W (couper le mot précédent) n'est pas repris : Chrome le réserve à la fermeture de l'onglet ;
// Ctrl+Retour arrière fait la même chose. Ctrl+A garde son sens navigateur (tout sélectionner).
// Calcul PUR (testé) : ce qu'il faut remplacer et où poser le curseur. L'application passe par execCommand
// pour rester dans l'historique d'annulation du navigateur : Ctrl+Z défait une coupe ou un collage.
function lineEdit(op, v, s, e, kill) {
  const W = c => /[\p{L}\p{N}_]/u.test(c);
  const bol = v.lastIndexOf('\n', s - 1) + 1, eolI = v.indexOf('\n', e), eol = eolI < 0 ? v.length : eolI;
  if ((op === 'killEnd' || op === 'killStart') && s !== e) return { from: s, to: e, insert: '', kill: v.slice(s, e) };
  if (op === 'killEnd') { const to = eol === s && s < v.length ? s + 1 : eol; return to > s ? { from: s, to, insert: '', kill: v.slice(s, to) } : null; }
  if (op === 'killStart') { const from = bol === s && s > 0 ? s - 1 : bol; return from < s ? { from, to: s, insert: '', kill: v.slice(from, s) } : null; }
  if (op === 'yank') return kill ? { from: s, to: e, insert: kill } : null;
  if (op === 'end') return { caret: eol };
  if (op === 'wordBack') { let i = s; while (i > 0 && !W(v[i - 1])) i--; while (i > 0 && W(v[i - 1])) i--; return { caret: i }; }
  if (op === 'wordFwd') { let i = e; while (i < v.length && !W(v[i])) i++; while (i < v.length && W(v[i])) i++; return { caret: i }; }
  return null;
}
function lineKeyOp(e) {
  if (e.metaKey || e.shiftKey && e.key !== '_') return null;
  if (e.ctrlKey && !e.altKey) return { k: 'killEnd', u: 'killStart', y: 'yank', e: 'end', _: 'undo' }[e.key.toLowerCase()] || null;
  if (e.altKey && !e.ctrlKey) return { b: 'wordBack', f: 'wordFwd' }[e.key.toLowerCase()] || null;
  return null;
}
let killed = '';                                          // dernier texte coupé (Ctrl+K / Ctrl+U), recollé par Ctrl+Y
function lineKeys(e) {
  const op = lineKeyOp(e), t = e.currentTarget; if (!op) return;
  e.preventDefault(); e.stopPropagation();
  if (op === 'undo') { document.execCommand('undo'); return; }
  const r = lineEdit(op, t.value, t.selectionStart, t.selectionEnd, killed); if (!r) return;
  if (r.caret != null) { t.setSelectionRange(r.caret, r.caret); return; }
  if (r.kill) killed = r.kill;
  t.setSelectionRange(r.from, r.to);
  const ok = r.insert ? document.execCommand('insertText', false, r.insert) : document.execCommand('delete');
  if (!ok) { t.setRangeText(r.insert, r.from, r.to, 'end'); t.dispatchEvent(new Event('input')); }
}
// Zone vide mais texte collé joint : le message EST ce texte. Sans consigne, la session lisait le fichier puis demandait
// quoi en faire ; on lui dit de le traiter comme s'il avait été tapé (commandes comprises).
function withAttachments(key, text) {
  const list = attList(key).filter(a => a.path), typed = text.trim();
  const refs = list.map(a => (a.pasted ? 'Texte collé (' + a.pasted + (a.pasted > 1 ? ' lignes' : ' ligne') + ')' : a.img ? 'Capture' : 'Fichier') + ' : "' + a.path + '"');
  const pasted = list.filter(a => a.pasted).length;
  const lead = !typed && pasted ? (pasted > 1 ? 'Mon message est dans les textes collés joints : lis-les en entier et fais ce qu’ils demandent, comme si je les avais tapés.'
                                              : 'Mon message est dans le texte collé joint : lis-le en entier et fais ce qu’il demande, comme si je l’avais tapé.') : '';
  return [typed || lead, ...refs].filter(Boolean).join(' ');
}
function clearAttachments(key) { for (const a of attList(key)) if (a.url) URL.revokeObjectURL(a.url); attachSets[key] = []; refreshAttach(key); }
async function uploadFile(key, file, pasted = 0) {
  if (!canWrite) return say(T('lecture seule à distance', 'read-only remotely'));
  if (file.size > ATT_MAX) return say(T('« ' + file.name + ' » non joint : trop gros (20 Mo au plus)', '"' + file.name + '" not attached: too big (20 MB max)'));
  const img = /^image\//.test(file.type);
  const a = { name: file.name || (img ? 'capture.png' : 'fichier'), img, size: file.size, url: img ? URL.createObjectURL(file) : null, path: null, pasted };
  attList(key).push(a); refreshAttach(key);
  try {
    const r = await fetch('/api/upload', { method:'POST', headers:{ 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(a.name) }, body: file });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.path) throw new Error(j.error || 'code ' + r.status);
    a.path = j.path;
    say(pasted ? T('texte collé joint en fichier (' + plural(pasted, 'ligne', 'lignes') + ') : la session le lira en entier, mise en forme comprise — × pour le retirer', 'pasted text attached as a file (' + plural(pasted, 'line', 'lines') + '): the session will read all of it, formatting included — × to remove it')
               : T('« ' + a.name + ' » joint', '"' + a.name + '" attached'));
  } catch (e) {
    const l = attList(key), i = l.indexOf(a); if (i >= 0) l.splice(i, 1); if (a.url) URL.revokeObjectURL(a.url);
    say(T('« ' + a.name + ' » non joint : ', '"' + a.name + '" not attached: ') + (e.message || T('échec de la demande', 'request failed')));
  }
  refreshAttach(key);
}
// Barre des pièces d'une zone : vignettes (retrait possible) + bouton « Joindre ». Se reconstruit à chaque changement.
function attachBar(key) {
  const bar = el('div', 'attach'); bar.dataset.key = key; fillAttach(bar); return bar;
}
function refreshAttach(key) { for (const bar of document.querySelectorAll('.attach')) if (bar.dataset.key === key) fillAttach(bar); }
function fillAttach(bar) {
  const key = bar.dataset.key; bar.replaceChildren();
  for (const a of attList(key)) {
    const chip = el('div', 'achip' + (a.path ? '' : ' up')); chip.title = a.path || T('envoi en cours…', 'uploading…');
    if (a.url) { const im = el('img'); im.src = a.url; im.alt = ''; chip.append(im); } else chip.append(el('span', 'aic', '📄'));
    chip.append(el('span', 'an', a.name), el('span', 'as', a.path ? Math.max(1, Math.round(a.size / 1024)) + T(' Ko', ' KB') : T('envoi…', 'uploading…')));
    const x = el('button', 'ax', '×'); x.title = T('Retirer (le message ne citera pas ce fichier)', 'Remove (the message will not mention this file)');
    x.onclick = () => { const l = attList(key), i = l.indexOf(a); if (i >= 0) l.splice(i, 1); if (a.url) URL.revokeObjectURL(a.url); refreshAttach(key); };
    chip.append(x); bar.append(chip);
  }
  const pick = el('input'); pick.type = 'file'; pick.multiple = true; pick.accept = ATT_ACCEPT; pick.hidden = true;
  pick.onchange = () => { for (const f of pick.files) uploadFile(key, f); pick.value = ''; };
  // .bl : le nom du bouton, masqué dans la zone de réponse d'un écran étroit (app.css).
  const b = el('button', 'quick', '📎'); b.append(el('span', 'bl', T(' Joindre', ' Attach'))); b.setAttribute('aria-label', T('Joindre', 'Attach')); b.type = 'button'; b.title = T('Joindre une capture ou un fichier — ou glisse-le sur la page, ou colle une capture (Ctrl+V)', 'Attach a screenshot or a file — or drag it onto the page, or paste a screenshot (Ctrl+V)');
  b.onclick = () => pick.click();
  bar.append(b, pick);
  if (!attList(key).length) bar.append(el('span', 'ahint', T('glisser un fichier ou coller une capture (Ctrl+V)', 'drag a file or paste a screenshot (Ctrl+V)')));
}
const activeAttach = () => { const bar = document.querySelector('#main .attach'); return bar && bar.dataset.key; };
const dropFiles = dt => dt && [...(dt.items || [])].some(i => i.kind === 'file');
document.addEventListener('dragover', e => {
  if (!dropFiles(e.dataTransfer)) return;
  e.preventDefault();                                    // sinon le navigateur ouvre le fichier à la place de la page
  e.dataTransfer.dropEffect = activeAttach() ? 'copy' : 'none';
  document.body.classList.toggle('dropping', !!activeAttach());
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', e => {
  if (!dropFiles(e.dataTransfer)) return;
  e.preventDefault(); document.body.classList.remove('dropping');
  const key = activeAttach(); if (!key) return say(T('ouvre une session (Répondre), une nouvelle session ou le message groupé pour joindre un fichier', 'open a session (Reply), a new session or the group message to attach a file'));
  for (const f of e.dataTransfer.files) uploadFile(key, f);
});
// ── Long texte collé ⇒ pièce jointe. Tapé dans la session, un texte part sur UNE ligne (les retours à la ligne
// deviennent des espaces, sinon Entrée enverrait le message trop tôt), est limité à 4 000 caractères et Claude Code le
// lit par morceaux de 1 024 qu'il prend chacun pour un collage distinct. En fichier, la session le lit en entier, mise
// en forme comprise — comme le « [Pasted text #1] » de Claude Code. Calcul PUR (testé) : null = on le colle tel quel. ──
const PASTE_FILE_CHARS = 1000, PASTE_FILE_LINES = 5;
function pastedAsFile(text, now) {
  const t = String(text == null ? '' : text).replace(/\r\n?/g, '\n'), lines = t.replace(/\n+$/, '').split('\n').length;
  if (!t.trim() || t.length < PASTE_FILE_CHARS && lines < PASTE_FILE_LINES) return null;
  let json = false; if (/^\s*[{[]/.test(t)) try { JSON.parse(t); json = true; } catch { /* pas du JSON : texte */ }
  const p = n => String(n).padStart(2, '0');
  return { name: 'texte-colle-' + p(now.getHours()) + p(now.getMinutes()) + p(now.getSeconds()) + (json ? '.json' : '.txt'), type: json ? 'application/json' : 'text/plain', lines, text: t };
}
const PASTE_ZONES = { 'sendtext': 'reply:', 'bc-text': 'bc' };   // zone de saisie → zone de pièces jointes qui la porte
document.addEventListener('paste', e => {
  const files = [...((e.clipboardData && e.clipboardData.files) || [])];
  if (!files.length) {
    const zone = e.target && PASTE_ZONES[e.target.id], key = activeAttach();
    if (!zone || !key || !key.startsWith(zone)) return;
    const f = pastedAsFile(e.clipboardData && e.clipboardData.getData('text/plain'), new Date()); if (!f) return;
    e.preventDefault();                                  // long texte collé : pièce jointe, pas une ligne aplatie et tronquée
    uploadFile(key, new File([f.text], f.name, { type: f.type }), f.lines);
    return;
  }
  const key = activeAttach(); if (!key) return;
  e.preventDefault();                                    // une capture collée devient une pièce jointe, pas du texte
  for (const f of files) uploadFile(key, f);
});

let sending = false;
// ── Commandes « / » dans les zones de saisie ──
// Taper « / » en début de zone ouvre le menu des commandes de la session (/api/commands : intégrées, skills et
// commandes du poste, du projet et des plugins activés). ↑ ↓ choisissent, Tab ou Entrée complètent, Échap ferme ;
// Entrée n'envoie que si le nom tapé est exactement celui d'une commande. Sous le menu, ce qu'il faut savoir avant
// d'envoyer : ouvre un menu dans le terminal, ne se rattrape pas, change aussi le réglage par défaut des prochaines
// sessions, ou attend la fin du tour. Le serveur refuse une commande inconnue (faute de frappe : dans le terminal,
// « /mod » + Entrée lance /model) ; « Envoyer quand même » reste possible, la liste pouvant être en retard.
const slashCache = new Map();                             // pid ('' : message groupé) → { at, commands, shortcuts }
async function loadCommands(pid) {
  const k = String(pid || ''), hit = slashCache.get(k), far = /^(.+):(\d+)$/.exec(k);
  if (hit && Date.now() - hit.at < 30000) return hit;
  try {
    const r = await (await fetch(far ? '/api/peer/' + encodeURIComponent(far[1]) + '/commands?pid=' + far[2] : '/api/commands' + (k ? '?pid=' + k : ''))).json();
    const v = { at: Date.now(), commands: r.commands || [], shortcuts: r.shortcuts || [] }; slashCache.set(k, v); return v;
  } catch { return hit || { at: 0, commands: [], shortcuts: [] }; }
}
const knownCommands = pid => (slashCache.get(String(pid || '')) || { commands: [] }).commands;
// Calcul PUR (testé) : ce que la zone contient vu comme une commande. null : pas une commande (texte ordinaire,
// chemin « /api/x »). `typing` : le nom est encore en cours de frappe (rien après lui) ⇒ `items`, les commandes à
// proposer — celles qui commencent par ce qui est tapé, puis celles qui le contiennent.
function slashState(value, commands) {
  const v = String(value || '').replace(/^\s+/, ''), m = /^\/[^\s/]*/.exec(v);
  if (!m || v[m[0].length] === '/' || /[\r\n]/.test(v)) return null;
  const token = m[0].toLowerCase(), rest = v.slice(token.length), typing = rest === '';
  if (token.length > 1 && !/^\/[a-z][a-z0-9_.:-]*$/.test(token)) return null;
  const cmd = commands.find(c => c.name === token) || null, q = token.slice(1);
  const items = !typing ? [] : commands.filter(c => c.name.startsWith(token)).concat(q ? commands.filter(c => !c.name.startsWith(token) && c.name.includes(q)) : []);
  return { token, typing, cmd, items, args: /\S/.test(rest) };
}
// Calcul PUR (testé) : les avertissements d'une commande prête à partir. `busy` : la session travaille ; `many` :
// message groupé.
function slashNotes(st, busy, many) {
  if (!st || st.token.length < 2) return [];
  if (!st.cmd) return st.typing && st.items.length ? [] : [T('commande absente de la liste : elle sera refusée (faute de frappe ?) — tu pourras l’envoyer quand même', 'command not in the list: it will be refused (typo?) — you will be able to send it anyway')];
  const c = st.cmd, dialog = c.dialog === 'always' || (c.dialog === 'bare' && !st.args), out = [];
  if (dialog) out.push(many ? T('ouvre un menu dans le terminal : refusée en message groupé', 'opens a menu in the terminal: refused in a grouped message') : T('ouvre un menu dans le terminal : il se pilote ensuite ici, au pavé de touches', 'opens a menu in the terminal: you then drive it here, with the key pad'));
  if (c.risky) out.push(many ? T('ne se rattrape pas : refusée en message groupé', 'cannot be undone: refused in a grouped message') : T('ne se rattrape pas', 'cannot be undone'));
  if (c.persist && st.args) out.push(T('change aussi le réglage par défaut des prochaines sessions', 'also changes the default for future sessions'));
  if (busy && !c.immediate) out.push(T('session au travail : exécutée à la fin du tour', 'session working: runs at the end of the turn'));
  return out;
}
const SLASH_SRC = { builtin: '', user: T('perso', 'user'), project: T('projet', 'project'), plugin: 'plugin' };
let slashSel = 0, slashShut = null;                       // ligne surlignée ; texte pour lequel le menu a été fermé (Échap)
function slashBox(inp) { let b = inp.parentNode.querySelector('.slashmenu'); if (!b) { b = el('div', 'slashmenu'); b.hidden = true; inp.after(b); } return b; }
function slashComplete(inp, c) {
  inp.value = c.name + (c.args || c.dialog === 'bare' ? ' ' : ''); inp.setSelectionRange(inp.value.length, inp.value.length);
  slashSel = 0; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.focus();
}
// Menu et notes sous la zone. `ctx()` rend { pid, busy, many } au moment du rendu (la session change sous la zone).
function slashRender(inp, ctx) {
  const box = slashBox(inp), c = ctx(), st = slashState(inp.value, knownCommands(c.pid));
  if (!st || slashShut === inp.value) { box.hidden = true; box.replaceChildren(); return null; }
  if (!slashCache.has(String(c.pid || ''))) { loadCommands(c.pid).then(() => { if (document.contains(inp)) slashRender(inp, ctx); }); }
  box.replaceChildren();
  const items = st.items.slice(0, 40); slashSel = Math.max(0, Math.min(slashSel, items.length - 1));
  items.forEach((x, i) => {
    const r = el('div', 'srow' + (i === slashSel ? ' sel' : ''));
    r.append(el('span', 'sn', x.name), el('span', 'sa', x.args || ''), el('span', 'sd', x.desc || ''));
    const tag = [SLASH_SRC[x.source], x.dialog === 'always' ? 'menu' : '', x.risky ? '⚠' : ''].filter(Boolean).join(' · '); if (tag) r.append(el('span', 'st', tag));
    r.onmousedown = e => { e.preventDefault(); slashComplete(inp, x); };
    box.append(r);
  });
  if (st.items.length > items.length) box.append(el('div', 'snote', T('… ' + (st.items.length - items.length) + ' de plus : précise le nom', '… ' + (st.items.length - items.length) + ' more: type more of the name')));
  if (st.cmd && !st.typing) { const r = el('div', 'srow info'); r.append(el('span', 'sn', st.cmd.name), el('span', 'sa', st.cmd.args || ''), el('span', 'sd', st.cmd.desc || '')); box.append(r); }
  if (st.cmd && st.cmd.forms.length && !st.args) for (const f of st.cmd.forms) { const b = el('button', 'quick', f); b.title = T('Sans menu dans le terminal', 'No menu in the terminal'); b.onmousedown = e => { e.preventDefault(); inp.value = f; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.focus(); }; box.append(b); }
  // /model : le choix qui s'arrête à la session, modèle par modèle (le nom tapé en argument, lui, change le défaut).
  if (st.cmd && st.cmd.name === '/model' && !st.args && c.it) for (const e of offeredModels()) {
    const b = el('button', 'quick', T(e.label + ' · cette session', e.label + ' · this session')); b.title = MODEL_HINT();
    b.onmousedown = ev => { ev.preventDefault(); inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true })); setSessionModel(c.it, e.match, e.label); }; box.append(b);
  }
  for (const n of slashNotes(st, c.busy, c.many)) box.append(el('div', 'snote', '⚠ ' + n));
  box.hidden = !box.childNodes.length;
  const cur = box.querySelector('.srow.sel'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  return box.hidden ? null : { st, items };
}
function slashAttach(inp, ctx) {
  loadCommands(ctx().pid);
  inp.addEventListener('input', () => { if (slashShut !== inp.value) slashShut = null; slashRender(inp, ctx); });
  inp.addEventListener('blur', () => { const b = slashBox(inp); setTimeout(() => { if (document.activeElement !== inp) b.hidden = true; }, 150); });
  inp.addEventListener('focus', () => slashRender(inp, ctx));
  inp.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || slashBox(inp).hidden) return;
    const open = slashRender(inp, ctx); if (!open) return;
    const pick = open.items[slashSel], stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { stop(); slashShut = inp.value; slashRender(inp, ctx); }
    else if (!open.items.length) return;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : open.items.length - 1)) % open.items.length; slashRender(inp, ctx); }
    else if (e.key === 'Tab' && !e.shiftKey && pick) { stop(); slashComplete(inp, pick); }
    // Entrée : complète tant que le nom tapé n'est pas exactement une commande (ou qu'une autre ligne est surlignée) ; sinon elle envoie.
    else if (e.key === 'Enter' && !e.shiftKey && pick && (!open.st.cmd || pick.name !== open.st.cmd.name)) { stop(); slashComplete(inp, pick); }
  });
}
// Avant d'envoyer une commande : confirmation de ce qui ne se rattrape pas ou change un réglage durable. Un texte sur
// plusieurs lignes (« /clear » puis une explication) est jugé sur sa première ligne, les suivantes comptant comme
// arguments : slashState, fait pour le menu, ne voit pas de commande dans un texte qui contient un retour à la ligne.
async function slashConfirm(text, pid, who) {
  const v = String(text || '').replace(/^\s+/, ''), nl = v.search(/[\r\n]/), more = nl >= 0 && /\S/.test(v.slice(nl));
  const st = slashState(nl >= 0 ? v.slice(0, nl) : v, knownCommands(pid)); if (!st || !st.cmd) return true;
  const why = st.cmd.risky ? T('Elle ne se rattrape pas.', 'It cannot be undone.') : st.cmd.persist && (st.args || more) ?T('Elle change aussi le réglage par défaut des prochaines sessions.', 'It also changes the default for future sessions.') : '';
  return !why || ask(T('Envoyer « ' + text.trim() + ' » à ' + who + ' ?\n\n' + (st.cmd.desc ? st.cmd.desc + '. ' : '') + why, 'Send "' + text.trim() + '" to ' + who + '?\n\n' + (st.cmd.desc ? st.cmd.desc + '. ' : '') + why), T('Envoyer', 'Send'));
}
const unknownAsk = name => ask(T('« ' + name + ' » n’est pas dans la liste des commandes de cette session (faute de frappe ?).\n\nDans le terminal, Entrée lancerait la commande la plus proche. L’envoyer quand même ?', '"' + name + '" is not in this session’s command list (typo?).\n\nIn the terminal, Enter would run the closest command. Send it anyway?'), T('Envoyer quand même', 'Send anyway'));
// Boutons de raccourci (ui.shortcuts de config.json, ou ceux par défaut) : une commande toute faite, en un clic.
async function shortcutBar(bar, pid, run) {
  const { shortcuts } = await loadCommands(pid); if (!document.contains(bar)) return;
  bar.replaceChildren();
  for (const s of shortcuts) { const b = el('button', 'quick cmd', s.label); b.title = s.command; b.onclick = async () => { if (!s.confirm || await ask(s.confirm, s.label)) run(s.command); }; bar.append(b); }
}
async function sendShortcut(it, command) {
  if (sending) return;
  if (link.down) return say(T('serveur injoignable', 'server unreachable'));
  if (!await slashConfirm(command, cmdKey(it), '« ' + label(it) + ' »')) return;
  let sent = false;   // rendu à l'appelant : la commande est partie (ou mise en file)
  sending = true; say(T('envoi de ' + command + ' à « ' + label(it) + ' »…', 'sending ' + command + ' to "' + label(it) + '"…'));
  try {
    const r = await (await fetch(sx(it, '/api/send?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ text: command, force: true }) })).json();
    say(r.error ? T('non envoyé : ', 'not sent: ') + r.error : T(command + (it.status === 'busy' ? ' mis en file pour « ' : ' envoyé à « ') + label(it) + ' »', command + (it.status === 'busy' ? ' queued for "' : ' sent to "') + label(it) + '"'));
    sent = !r.error;
  } catch { say(T('échec de la demande', 'request failed')); }
  sending = false; tick();
  return sent;
}
// MODÈLE POUR CETTE SESSION SEULEMENT. « /model <nom> » change aussi le réglage par défaut des prochaines sessions ;
// le serveur rejoue donc le menu /model du terminal (curseur sur le modèle, touche « s ») en relisant l'écran à chaque
// pas (/api/model). Proposés : les modèles de ui.models marqués `offer`, comme dans « Nouvelle session ».
const offeredModels = () => (ui().models || []).filter(e => e.offer !== false);
const MODEL_HINT = () => T('Change le modèle de CETTE session seulement : le réglage par défaut des prochaines sessions ne bouge pas. Session inactive requise ; la conversation est relue par le nouveau modèle (réponse suivante plus lente).', 'Changes the model of THIS session only: the default for future sessions is untouched. The session must be idle; the conversation is re-read by the new model (slower next answer).');
async function setSessionModel(it, match, name) {
  if (!it || it.kind !== 'open' || sending) return;
  if (link.down) return say(T('serveur injoignable', 'server unreachable'));
  sending = true; say(T('« ' + label(it) + ' » : passage sur ' + name + '…', '"' + label(it) + '": switching to ' + name + '…'));
  try {
    const r = await (await fetch('/api/model?pid=' + it.pid, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ model: match }) })).json();
    say(r.error ? T('modèle non changé : ', 'model not changed: ') + r.error : T('« ' + label(it) + ' » passe sur ' + name + ' — cette session seulement', '"' + label(it) + '" now uses ' + name + ' — this session only'));
  } catch { say(T('échec de la demande', 'request failed')); }
  sending = false; tick(); setTimeout(refreshScreen, 400);
}
function modelPicker(live) {
  const s = el('select', 'quick'); s.title = MODEL_HINT();
  const first = el('option', null, T('Modèle (cette session)…', 'Model (this session)…')); first.value = ''; s.append(first);
  for (const e of offeredModels()) { const o = el('option', null, e.label); o.value = e.match; s.append(o); }
  s.onchange = () => { const o = s.selectedOptions[0], v = s.value; s.value = ''; if (v) setSessionModel(live(), v, o.textContent); };
  return s;
}
async function sendReply(force = false) {
  const it = selected && byKey(selected), inp = $('sendtext');
  if (!isLive(it) || !inp || sending) return;
  if (link.down) return say(T('serveur injoignable — le message reste dans la zone, à renvoyer une fois reconnecté', 'server unreachable — the message stays in the box, send it again once reconnected'));
  const akey = 'reply:' + it.key;
  if (attBusy(akey)) return say(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  const text = withAttachments(akey, inp.value);
  if (!text) { const sg = suggestShown(it, inp); if (sg) launchSuggestion(it, sg, suggestGuessed); return; }
  if (!force && !await slashConfirm(text, cmdKey(it), '« ' + label(it) + ' »')) return;
  const queued = it.status === 'busy';
  sending = true; inp.disabled = $('sendbtn').disabled = true; say(T((queued ? 'mise en file pour « ' : 'envoi à « ') + label(it) + ' »…', (queued ? 'queueing for "' : 'sending to "') + label(it) + '"…'));
  try {
    const r = await (await fetch(sx(it, '/api/send?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(force ? { text, force: true } : { text }) })).json();
    if (r.unknownCommand && !force && await unknownAsk(r.unknownCommand)) { sending = false; return sendReply(true); }
    if (r.error) say(T('non envoyé : ', 'not sent: ') + r.error); else { draftSave(sessionStorage, it.key, ''); draftTell(it.key, ''); inp.value = ''; growArea(inp); clearAttachments(akey); say(queued ? T('mis en file pour « ' + label(it) + ' » — Claude Code le prendra dès qu’il peut', 'queued for "' + label(it) + '" — Claude Code will take it as soon as it can') : T('envoyé à « ' + label(it) + ' »', 'sent to "' + label(it) + '"')); }
  } catch { say(T('échec de la demande', 'request failed')); }
  sending = false; tick();
}
// PROPOSITION DE PROMPT : le texte grisé que Claude Code affiche dans l'invite vide après un tour (Tab dans le
// terminal pour l'accepter). Lue par le serveur avec l'écran (/api/screen → suggestion). Comme dans le terminal, elle
// s'affiche DANS la zone de réponse vide, en texte grisé : Entrée (ou le bouton « ▶ Lancer », qui remplace « Envoyer »
// tant que la zone est vide) la tape dans la session, le serveur revérifiant juste avant qu'elle est ENCORE exactement
// à l'écran. Coupée à l'écran (« … »), elle n'est pas tapée mais acceptée dans le terminal (Tab, Entrée) : le serveur
// n'en connaît pas la fin. Tab dans la zone vide, ✎ ou la touche p la recopient dans la zone pour l'ajuster.
// PROPOSITION DE REPLI (suggestionOf) : même place, marquée 💭 ; « ▶ Envoyer » la tape comme une réponse ordinaire.
let suggestion = null, suggestKey = null, suggestGuessed = false, suggestHint = '', promptSugSig = '';
function renderSuggest(it, s) {
  const live = byKey(it.key) || it, p = canWrite && (it.status === 'idle' || it.status === 'shell') ? suggestionOf(live, s) : null;
  s = p ? p.text : null;
  const hint = p ? stepHint(live.steps, s) : '';
  const sig = p ? (p.guessed ? '💭' : '') + s + (hint ? '\n→' + hint : '') : '';
  if (suggestKey === it.key && promptSugSig === sig) return;
  suggestKey = it.key; suggestion = s; suggestGuessed = !!(p && p.guessed); suggestHint = hint; promptSugSig = sig;
  renderDetail();                                        // texte grisé et bouton de la zone de réponse
}
// La proposition à montrer dans la zone de réponse de `it`, ou null (zone non vide : on y tape autre chose).
function suggestShown(it, inp) {
  return it && inp && !inp.value && !inp.disabled && suggestion && suggestKey === it.key && (it.status === 'idle' || it.status === 'shell') ? suggestion : null;
}
// Bouton principal et ✎ selon que la zone est vide (proposition à lancer) ou non (envoyer ce qui est tapé).
function syncSendBtn(it) {
  const inp = $('sendtext'), btn = $('sendbtn'), ed = $('sugedit'); if (!inp || !btn) return;
  const s = suggestShown(it, inp), queue = it && it.status === 'busy';
  btn.textContent = s ? (suggestGuessed ? T('▶ Envoyer', '▶ Send') : T('▶ Lancer', '▶ Launch')) : queue ? T('Mettre en file', 'Queue') : T('Envoyer', 'Send');
  btn.title = !s ? '' : suggestGuessed ? T('Tape cette réponse probable dans la session et l’envoie  ( Entrée )', 'Types this likely reply into the session and sends it  ( Enter )')
    : s.endsWith('…') ? T('Accepte la proposition dans le terminal (Tab puis Entrée) : c’est son texte complet qui part, pas la version coupée', 'Accepts the suggestion in the terminal (Tab then Enter): its full text is sent, not the cut-off version')
    : T('Tape cette proposition dans la session et l’envoie (revérifiée à l’écran juste avant)  ( Entrée )', 'Types this suggestion into the session and sends it (checked again on screen just before)  ( Enter )');
  if (ed) ed.hidden = !s;
}
function fillSuggestion() {
  const inp = $('sendtext'); if (!inp || inp.disabled || !suggestion) return false;
  inp.value = suggestion.endsWith('…') ? suggestion.slice(0, -1).trimEnd() : suggestion; growArea(inp); syncSendBtn(selected && byKey(selected)); inp.focus(); return true;
}
async function launchSuggestion(it, text, guessed) {
  if (!text || sending) return;
  sending = true; say(T('lancement de la proposition dans « ' + label(it) + ' »…', 'launching the suggestion in "' + label(it) + '"…'));
  try {
    const r = await (await fetch(sx(it, '/api/send?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(guessed ? { text, guessed: true } : { text, suggestion: true }) })).json();
    if (r.error) say(T('non lancée : ', 'not launched: ') + r.error); else say(T('proposition lancée dans « ' + label(it) + ' »', 'suggestion launched in "' + label(it) + '"'));
  } catch { say(T('échec de la demande', 'request failed')); }
  sending = false; tick();
}
// Ce que fait le clic sur une ligne des notifications. Une session FERMÉE depuis (fermeture automatique, le plus
// souvent) est rouverte, puis affichée : la notification dit qu'elle attend quelque chose, et il fallait sinon la
// retrouver dans « Fermées ». Pas pour ce que le serveur a fait seul (`auto` : « fermée automatiquement »…) — ce clic
// sert à regarder, pas à défaire — ni en lecture seule : la session est alors seulement affichée, si elle est listée.
// PURE (testée : server/test/notif-click-page.test.ts). `it` : l'élément de la liste qui porte cette session, ou null.
function notifClick(nf, it, write) {
  if (nf.pass) return 'pass';
  if (nf.hd) return 'run';
  if (nf.kind === 'launcher') return 'launcher';
  if (nf.kind === 'connection' || !nf.sessionId) return 'none';
  if (it && it.kind !== 'closed') return 'select';
  if (write && nf.kind !== 'auto') return 'reopen';
  return it ? 'select' : 'gone';
}
async function reopen(it) {
  say(T('réouverture de « ' + label(it) + ' »…', 'reopening "' + label(it) + '"…'));
  try { const r = await post('/api/reopen?id=' + it.sessionId); say(r.error ? T('refusé : ', 'refused: ') + r.error : T('nouvel onglet ouvert — la session apparaît dans quelques secondes', 'new tab opened — the session appears in a few seconds')); }
  catch { say(T('échec de la demande', 'request failed')); }
}
const resumeCmd = it => (it.cwd ? 'cd "' + it.cwd + '"; ' : '') + 'claude --dangerously-skip-permissions --resume ' + it.sessionId;
async function copyCmd(it) { try { await navigator.clipboard.writeText(resumeCmd(it)); say(T('commande de reprise copiée', 'resume command copied')); } catch { say(T('copie refusée par le navigateur', 'copy refused by the browser')); } }
const primary = it => { touchRecent(it.key); if (it.kind === 'pass' || it.kind === 'peer') return undefined; return it.kind === 'run' ? (!it.run.running && it.resumed ? select(it.resumed, true) : !it.run.running && it.run.sessionId && !it.run.cwdGone ? openRunConversation(it.run) : undefined) : it.kind === 'open' ? openTab(it) : reopen(it); };
// ── BOUTONS D'ACTION SELON L'ÉTAT. actionsFor est PURE (testée) : ce que la session ou le run permet MAINTENANT.
// Règles : une action qui n'a pas de sens dans cet état est ABSENTE ; une action qui en aura plus tard est GRISÉE avec sa
// raison en infobulle ; il y a UNE seule action principale. ctx : { noTab, canWrite, remote }.
// Relecture d'une PR par une session NEUVE : elle n'a pas écrit le code, elle le lit sans le récit de celle qui l'a fait.
// freshReview est PURE (testée par server/test/fresh-review-page.test.ts) : la session → le formulaire « Nouvelle
// session » prérempli ({ title, prompt, tags, note }), ou null sans PR ouverte. Rien n'est lancé : on relit, on lance.
function freshReview(it) {
  if (!it || !it.pr || (it.prInfo && it.prInfo.state !== 'OPEN')) return null;
  const n = it.pr, what = it.title || it.name || '', branch = it.git && it.git.branch ? it.git.branch : '';
  const prompt = T(
    'Relis la pull request #' + n + ' de ce dépôt avec un regard neuf : tu n’as pas participé à son écriture.' + (what ? '\nSujet : ' + what + '.' : '') + (branch ? '\nBranche : ' + branch + '.' : '') + '\n\n'
    + '1. Lis sa description et son diff complet (`gh pr view ' + n + '`, `gh pr diff ' + n + '`), puis le code autour de ce qui change.\n'
    + '2. Cherche les bugs, les régressions, les cas que les tests ne couvrent pas et les écarts avec les règles du dépôt (CLAUDE.md).\n'
    + '3. Vérifie ce que tu peux vérifier (lire, lancer les tests) au lieu de le supposer.\n\n'
    + 'Ne modifie aucun fichier, ne pousse rien, ne commente pas la pull request. Rends-moi une liste de constats classés par gravité, chacun avec le fichier, la ligne et un scénario concret, puis ton avis : prête à merger, ou non et pourquoi.',
    'Review pull request #' + n + ' of this repository with fresh eyes: you took no part in writing it.' + (what ? '\nSubject: ' + what + '.' : '') + (branch ? '\nBranch: ' + branch + '.' : '') + '\n\n'
    + '1. Read its description and its whole diff (`gh pr view ' + n + '`, `gh pr diff ' + n + '`), then the code around what changes.\n'
    + '2. Look for bugs, regressions, cases the tests do not cover and departures from the repository’s rules (CLAUDE.md).\n'
    + '3. Check what you can check (read, run the tests) instead of assuming it.\n\n'
    + 'Change no file, push nothing, do not comment on the pull request. Give me a list of findings sorted by severity, each with the file, the line and a concrete scenario, then your verdict: ready to merge, or not and why.');
  return { title: T('Relecture de la PR #' + n, 'Review of PR #' + n), prompt, tags: (it.tags || []).filter(t => t && ['domaine', 'outil', 'fonction'].includes(t.axis)).map(t => ({ axis: t.axis, v: t.v })).slice(0, 8),
    note: T('Premier message d’une session neuve, qui relira la PR #' + n + ' sans avoir vu la conversation qui l’a écrite : relis-le, ajuste-le, puis « Lancer ». Elle s’ouvre dans le dossier de la session d’origine et ne doit rien y modifier.',
      'First message of a fresh session, which will review PR #' + n + ' without having seen the conversation that wrote it: read it, adjust it, then "Launch". It opens in the folder of the original session and must change nothing there.') };
}
// Reprise du SUJET d'une demande du lanceur par une session NEUVE. « Reprendre dans un onglet » rouvre la conversation
// du run telle quelle, sans passer par le formulaire « Nouvelle session » : ses amorces (cadrage, flux de travail du
// dépôt et ses options) n'y sont donc pas offertes. runTakeover est PURE (testée par server/test/run-takeover-page.test.ts) :
// le run → le formulaire prérempli ({ title, prompt, tags, note }), ou null pour un run en cours ou sans demande.
// La première ligne du message est le sujet : une amorce posée devant le prend tel quel, et le nom de branche
// proposé en vient. Rien n'est lancé, et le lanceur n'en sait rien : la demande garde son étape.
function runTakeover(it) {
  const r = it && it.kind === 'run' ? it.run : null;
  if (!r || r.running || !r.hd) return null;
  const ref = 'HD-' + r.hd, what = String(r.title || '').replace(/\s+/g, ' ').trim().slice(0, 200), phase = r.phase || 'diagnostic';
  const prompt = T(
    ref + (what ? ' — ' + what : '') + '\n\n'
    + 'Je reprends moi-même cette demande, sur laquelle le lanceur a déjà travaillé (run affiché : ' + phase + ').\n\n'
    + 'Lis d’abord la demande' + (r.dir ? ' et le dossier « ' + r.dir + ' » des runs du lanceur (brief, résultat du run)' : '') + ' : ce que le lanceur conclut est un point de départ à vérifier, pas un acquis.\n\n'
    + 'N’ouvre aucune PR, ne merge rien et n’écris à personne sans mon go.\n\n'
    + 'Ne lance rien en production (migration, script, correction de données) sans mon go : montre-moi d’abord ce que tu comptes exécuter et le résultat d’un essai à blanc.',
    ref + (what ? ' — ' + what : '') + '\n\n'
    + 'I am taking this request over myself; the launcher has already worked on it (run shown: ' + phase + ').\n\n'
    + 'First read the request' + (r.dir ? ' and the folder "' + r.dir + '" of the launcher’s runs (brief, result of the run)' : '') + ': what the launcher concludes is a starting point to check, not a given.\n\n'
    + 'Open no pull request, merge nothing and write to nobody without my go-ahead.\n\n'
    + 'Run nothing in production (migration, script, data fix) without my go-ahead: first show me what you intend to run and the result of a dry run.');
  // Le tag « reprise-demande » est ce à quoi la page reconnaît ensuite la session (takeoverSession, TAKEN_FN).
  return { title: T('Reprendre ' + ref, 'Take over ' + ref), prompt, tags: [...(it.tags || []).filter(t => t && ['domaine', 'outil', 'fonction'].includes(t.axis) && t.v !== 'reprise-demande').map(t => ({ axis: t.axis, v: t.v })).slice(0, 7), { axis: 'fonction', v: 'reprise-demande' }],
    note: T('Premier message d’une session neuve, qui reprend le sujet de ' + ref + ' sans la conversation du lanceur : relis-le, choisis le dossier du dépôt concerné, puis « Lancer ». Une amorce (boutons sous le message : cadrage, flux de travail du dépôt…) se pose devant le sujet. Le lanceur n’en est pas informé : la demande garde son étape, et affiche « reprise en session » tant que cette session est ouverte (elle se reconnaît à son tag « reprise-demande »).',
      'First message of a fresh session, which takes the subject of ' + ref + ' over without the launcher’s conversation: read it, choose the folder of the repository concerned, then "Launch". A starter (buttons under the message: scoping, the repository’s workflow…) goes in front of the subject. The launcher is not told: the request keeps its stage, and shows "taken over in a session" as long as this session is open (it is recognised by its "reprise-demande" tag).') };
}
// Session de CADRAGE d'une demande ouverte par la carte « Ouvrir un cadrage » : le lanceur crée la demande de cadrage et
// s'arrête là, le cadrage reste à mener. scopingTakeover est PURE (testée par server/test/run-takeover-page.test.ts) :
// demande d'origine, demande de cadrage, titre, dossier du run affiché → le formulaire « Nouvelle session » prérempli.
// La première ligne cite la demande de cadrage : c'est à elle que la page reconnaît ensuite la session (scopingSession).
function scopingTakeover(hd, ticket, title, dir) {
  const ref = 'HD-' + ticket, from = 'HD-' + hd, what = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 200), folder = String(dir || '').split(/[\\/]/)[0];
  const prompt = T(
    ref + ' — cadrage ouvert depuis ' + from + (what ? ' « ' + what + ' »' : '') + '\n\n'
    + 'Ce chantier est à cadrer avant tout développement : questions de décision, lots, document de cadrage.\n\n'
    + 'Lis d’abord la demande ' + ref + ', puis la demande d’origine ' + from + (folder ? ' et le dossier « ' + folder + ' » des runs du lanceur (diagnostic, réponses du demandeur)' : '') + ' : ce que le lanceur conclut est un point de départ à vérifier, pas un acquis.\n\n'
    + 'Ne code rien, n’ouvre aucune PR et n’écris à personne sans mon go.',
    ref + ' — scoping opened from ' + from + (what ? ' "' + what + '"' : '') + '\n\n'
    + 'This work is to be scoped before any development: decision questions, lots, scoping document.\n\n'
    + 'First read request ' + ref + ', then the original request ' + from + (folder ? ' and the folder "' + folder + '" of the launcher’s runs (diagnosis, answers of the requester)' : '') + ': what the launcher concludes is a starting point to check, not a given.\n\n'
    + 'Write no code, open no pull request and write to nobody without my go-ahead.');
  return { title: T('Cadrage de ' + ref, 'Scoping of ' + ref), prompt, tags: [{ axis: 'fonction', v: 'cadrage' }],
    note: T('Premier message d’une session neuve, qui mène le cadrage de ' + ref + ' ouvert depuis ' + from + ' : relis-le, choisis le dossier du dépôt concerné, pose l’amorce de cadrage (bouton sous le message), puis « Lancer ». Le lanceur n’en est pas informé : ' + from + ' garde son étape, et affiche « cadrage en cours » tant que cette session est ouverte.',
      'First message of a fresh session, which runs the scoping of ' + ref + ' opened from ' + from + ': read it, choose the folder of the repository concerned, put the scoping starter in front (button under the message), then "Launch". The launcher is not told: ' + from + ' keeps its stage, and shows "scoping under way" as long as this session is open.') };
}
const WRITE_ACTIONS = new Set(['focus', 'interrupt', 'reopen', 'fav', 'hide', 'close', 'relaunch', 'resume', 'handoff', 'handoffAuto', 'transfer']);
function actionsFor(it, ctx) {
  const c = ctx || {}, out = [];
  const add = (id, label, title, o) => out.push(Object.assign({ id, label, title: title || '', primary: false, disabled: false, why: null }, o || {}));
  const fav = () => add('fav', it.fav ? T('★ Favori', '★ Favourite') : T('☆ Favori', '☆ Favourite'), (it.fav ? T('Retirer des favoris', 'Remove from favourites') : T('Mettre en favori', 'Add to favourites')) + '  ( f )', { on: !!it.fav });
  let main = null;
  if (it.kind === 'run') {
    const r = it.run || {}, sid = r.sessionId || it.sessionId;
    // Dossier de lancement disparu (worktree supprimé) : `claude --resume` serait refusé — grisé, avec sa raison.
    if (!r.running && sid && r.cwdGone) add('resume', T('↻ Reprendre dans un onglet', '↻ Resume in a tab'), '', { disabled: true, why: T('Le dossier de lancement de ce run n’existe plus (worktree supprimé) : sa conversation ne peut plus être rouverte dans un onglet. Elle reste lisible ici.', 'The launch folder of this run no longer exists (worktree removed): its conversation can no longer be reopened in a tab. It can still be read here.') });
    else if (!r.running && it.resumed) { add('session', T('Voir la session', 'View the session'), T('La conversation de ce run est rouverte dans un onglet : elle continue dans cette session, c’est là qu’on lui répond  ( Entrée )', 'The conversation of this run is reopened in a tab: it goes on in that session, that is where you reply  ( Enter )')); main = 'session'; }
    else if (!r.running && sid) { add('resume', T('↻ Reprendre dans un onglet', '↻ Resume in a tab'), 'claude --resume ' + sid + T(' — pour l’inspecter ou la questionner ; le lanceur ne la reprend pas', ' — to inspect or question it; the launcher does not resume it')); main = 'resume'; }
    // Run terminé d'une demande : reprendre le SUJET (pas la conversation) dans une session neuve, par le formulaire
    // « Nouvelle session » et ses amorces. Il n'écrit rien : jouable à distance en lecture seule, comme « freshReview ».
    if (!r.running && r.hd) add('takeover', T('🧑‍💻 Reprendre dans une session neuve', '🧑‍💻 Take over in a fresh session'), T('Ouvre le formulaire « Nouvelle session » prérempli avec la demande HD-' + r.hd + ' et le dossier de ce run : une session vierge reprend le sujet, et les amorces du formulaire (cadrage, flux de travail du dépôt et ses options) s’y appliquent. Rien n’est lancé avant « Lancer » ; le lanceur n’en est pas informé.', 'Opens the "New session" form prefilled with request HD-' + r.hd + ' and the folder of this run: a blank session takes the subject over, and the starters of the form (scoping, the repository’s workflow and its options) apply. Nothing is launched before "Launch"; the launcher is not told.'));
    add('launcher', T('Vue 🤖 Lanceur', '🤖 Launcher view'));
  } else if (it.kind === 'peer') {
    add('copy', T('Copier la commande de reprise', 'Copy the resume command'), it.resumeCmd || '');   // session d'un autre poste : ni onglet, ni fermeture, ni relance d'ici
    fav();
  } else if (it.headless) {
    fav();                                     // automate sans terminal : ni onglet, ni réponse, ni fermeture
  } else if (it.kind === 'open') {
    const idle = it.status === 'idle';
    if (!c.remote) add('focus', T('Afficher l\'onglet', 'Show the tab'), T('Met l’onglet de la session au premier plan  ( Entrée )', 'Brings the session tab to the front  ( Enter )'));
    // Au travail seulement : Échap dans son terminal arrête le tour, la session reste ouverte et attend un message.
    if (it.status === 'busy') add('interrupt', T('⏹ Interrompre', '⏹ Interrupt'), T('Arrête le tour en cours, comme Échap dans le terminal ; la session reste ouverte et attend ton message', 'Stops the current turn, like Esc in the terminal; the session stays open and waits for your message'));
    add('copy', T('Copier la commande de reprise', 'Copy the resume command'), it.resumeCmd || '');
    fav();
    add('fork', T('⑂ Nouvelle session à partir de celle-ci', '⑂ New session from this one'), T('Ouvre une NOUVELLE session qui reprend toute cette conversation (claude --resume … --fork-session) ; celle-ci n’est pas touchée  ( d )', 'Opens a NEW session that carries over this whole conversation (claude --resume … --fork-session); this one is not touched  ( d )'));
    // PR ouverte (ou d'état pas encore lu) : la faire relire par une session qui n'a pas écrit le code.
    if (it.pr && !(it.prInfo && it.prInfo.state !== 'OPEN')) add('freshReview', T('🔎 Faire relire la PR par une session neuve', '🔎 Have the PR reviewed by a fresh session'), T('Ouvre le formulaire « Nouvelle session » prérempli : une session vierge, dans le même dossier, relit la PR #' + it.pr + ' sans avoir vu cette conversation. Rien n’est lancé avant « Lancer ».', 'Opens the "New session" form prefilled: a blank session, in the same folder, reviews PR #' + it.pr + ' without having seen this conversation. Nothing is launched before "Launch".'));
    add('close', T('✕ Fermer la session', '✕ Close the session'), T('Quitte la session (/exit) ; la conversation reste reprenable  ( x )', 'Quits the session (/exit); the conversation can still be reopened  ( x )'));
    add('relaunch', T('↻ Fermer et rouvrir', '↻ Close and reopen'), T('Ferme la session (/exit) et la reprend aussitôt dans un nouvel onglet (claude --resume) ; la conversation est conservée', 'Closes the session (/exit) and resumes it right away in a new tab (claude --resume); the conversation is kept'),
      idle ? null : { disabled: true, why: T('possible seulement quand la session est inactive', 'only possible when the session is idle') });
    add('handoff', T('⇢ Passer la main à une session neuve', '⇢ Hand over to a fresh session'), T('La session écrit une note de passation (skill /handoff), une session neuve s’ouvre dans le même dossier et reprend à partir de cette note, puis celle-ci se ferme (reprenable depuis « Fermées »)', 'The session writes a handoff note (/handoff skill), a fresh session opens in the same folder and picks up from that note, then this one closes (reopenable from "Closed")'),
      idle ? null : { disabled: true, why: T('possible seulement quand la session est inactive', 'only possible when the session is idle') });
    add('handoffAuto', c.handoffAuto ? T('⟳ Passation auto : oui', '⟳ Auto handoff: on') : T('⟳ Passation auto : non', '⟳ Auto handoff: off'), T('Oui : au-delà du seuil rouge du contexte, la passation se fait seule dès que la session est au repos depuis 30 s, sans question en attente ; la case suit la session neuve', 'On: past the red context threshold, the handoff runs by itself once the session has been idle for 30 s with no pending question; the setting follows the fresh session'), { on: !!c.handoffAuto });
    if (c.team) add('transfer', T('📨 Transférer à un collègue', '📨 Hand over to a colleague'), T('La session écrit une note de passation (skill /handoff), envoyée au poste d’un collègue de l’équipe avec le dépôt, la branche et le commit — et la conversation complète si tu la joins ; il la lit puis ouvre une session dessus. Cette session reste ouverte', 'The session writes a handoff note (/handoff skill), sent to a team colleague’s machine with the repository, branch and commit — and the full conversation if you attach it; they read it, then open a session on it. This session stays open'),
      idle ? null : { disabled: true, why: T('possible seulement quand la session est inactive', 'only possible when the session is idle') });
    // Onglet introuvable : la relance devient le geste principal (si elle est possible), sinon on retente l'onglet.
    main = c.noTab && idle ? 'relaunch' : !c.remote ? 'focus' : null;
  } else {
    add('reopen', T('Rouvrir dans un nouvel onglet', 'Reopen in a new tab'), T('Reprend la conversation là où elle s’était arrêtée (claude --resume)  ( Entrée )', 'Picks the conversation up where it left off (claude --resume)  ( Enter )'));
    add('copy', T('Copier la commande de reprise', 'Copy the resume command'), it.resumeCmd || '');
    fav();
    add('fork', T('⑂ Nouvelle session à partir de celle-ci', '⑂ New session from this one'), T('Ouvre une NOUVELLE session qui reprend toute cette conversation (claude --resume … --fork-session)  ( d )', 'Opens a NEW session that carries over this whole conversation (claude --resume … --fork-session)  ( d )'));
    add('hide', it.hidden ? T('Ré-afficher dans la liste', 'Show in the list again') : T('Masquer', 'Hide'), it.hidden ? T('La remet dans « Fermées, reprenables »  ( x )', 'Puts it back in "Closed, reopenable"  ( x )') : T('La retire de la liste ; la recherche la retrouve, le transcript est intact  ( x )', 'Removes it from the list; search still finds it, the transcript is intact  ( x )'));
    main = 'reopen';
  }
  if (c.canWrite === false) for (const a of out) if (WRITE_ACTIONS.has(a.id) && !a.disabled) { a.disabled = true; a.why = T('lecture seule à distance', 'read-only remotely'); }
  const m = out.find(a => a.id === main && !a.disabled);
  if (m) m.primary = true;
  return out;
}
// Ce que fait chaque action. Le gestionnaire relit l'élément par sa clé au clic : la barre survit aux rafraîchissements,
// l'objet qu'elle a vu à sa création peut être périmé.
const ACTION_RUN = {
  focus: it => primary(it), reopen: it => primary(it), resume: it => openRunConversation(it.run), session: it => select(it.resumed, true), launcher: () => openLauncher(),
  interrupt: it => interrupt(it), copy: it => copyCmd(it), fav: it => toggleFav(it), hide: it => setHidden([it], !it.hidden), close: it => closeSession(it), relaunch: it => relaunch(it),
  fork: it => openNew({ sessionId: it.sessionId, title: it.title, cwd: it.cwd, tags: it.tags }),
  handoff: it => handoff(it), handoffAuto: it => toggleHandoffAuto(it), transfer: it => transfer(it),
  freshReview: it => { const p = freshReview(it); if (p) openNew(null, p, (it.git && it.git.top) || it.cwd); else say(T('cette session n’a pas de PR ouverte', 'this session has no open PR')); },
  takeover: it => { const p = runTakeover(it); if (p) openNew(null, takeoverForm(p, it.run.hd)); else say(T('ce run est encore en cours', 'this run is still running')); },
};
// Barre d'actions persistante : posée dans `holder` (hors de l'en-tête reconstruit toutes les 2 s) et refaite SEULEMENT
// quand la liste change (actions, libellés, principale, grisées) — le survol, l'infobulle et le focus restent.
// Bandeau du détail sur UNE ligne (zone large) : quand le nom, l'état et les actions n'y tiennent pas, l'état passe sur
// une deuxième ligne (classe « two » : la mise en page des zones étroites) au lieu d'être rogné sans rien dire — derrière
// un titre long, le dossier, le modèle et le contexte disparaissaient. Mesuré sur une ligne, à chaque tour.
// stickTwo est PURE (testée : server/test/run-open-page.test.ts) : une fois sur deux lignes, on y reste tant qu'il ne
// reste pas 60 px de marge — le verbe et les compteurs de l'état changent de largeur à chaque tour.
function stickTwo(need, room, was) { return need > room - (was ? 60 : 0); }
function fitStick() {
  const st = $('dstick'); if (!st) return;
  const was = st.classList.contains('two'); st.classList.remove('two');
  const t = st.querySelector('.dtitle'), s = st.querySelector('.sline'), a = $('dacts');
  if (NARROW.matches || !t || !s) return;
  const cs = getComputedStyle(st); if (cs.flexWrap !== 'nowrap') return;   // zone étroite : déjà sur deux lignes
  const room = st.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), gap = parseFloat(cs.columnGap) || 0;
  st.classList.toggle('two', stickTwo(t.scrollWidth + s.scrollWidth + (a ? a.offsetWidth : 0) + 2 * gap, room, was));
}
function actionBar(holder, it, list) {
  if (!holder) return;
  const narrow = NARROW.matches;
  const sig = it.key + '|' + (narrow ? 'n' : 'w') + '|' + list.map(a => [a.id, a.label, a.title, a.primary ? 1 : 0, a.disabled ? 1 : 0, a.why || ''].join('~')).join('|');
  if (holder.dataset.sig === sig) return;
  holder.dataset.sig = sig;
  const key = it.key, box = el('div', 'actions');
  const button = a => {
    const b = el('button', a.primary ? 'primary' : null, a.label);
    b.dataset.act = a.id;
    b.title = a.disabled && a.why ? a.why : a.title;
    b.disabled = a.disabled;
    if (a.id === 'fav' && a.on) b.style.color = 'var(--fav)';
    b.onclick = () => { closeActionMenus(); const cur = byKey(key) || it; const f = ACTION_RUN[a.id]; if (f) f(cur.kind === 'run' && it.kind === 'run' ? pickRun(cur) : cur); };
    return b;
  };
  // En vue : l'action principale et les gestes de tous les jours (onglet, fermer, rouvrir, reprendre) ; le reste
  // dans le menu « ⋯ », sauf s'il n'y en a qu'une (un menu pour un seul bouton ne fait rien gagner).
  // Écran étroit : seuls restent en vue « Interrompre » et l'action principale quand elle sert depuis un téléphone
  // (rouvrir, reprendre — pas « Afficher l'onglet », qui agit sur l'écran du poste) ; le reste est dans « ⋯ ».
  const inView = a => narrow ? a.id === 'interrupt' || (a.primary && a.id !== 'focus') : a.primary || ACTIONS_IN_VIEW.has(a.id);
  const inMenu = list.filter(a => !inView(a)), shown = inMenu.length > 1 ? list.filter(a => !inMenu.includes(a)) : list;
  for (const a of shown) box.append(button(a));
  if (shown !== list) {
    const wrap = el('span', 'amenu'), tg = el('button', 'amtg', '⋯'), pop = el('div', 'ampop');
    tg.title = T('Autres actions : ', 'More actions: ') + inMenu.map(a => a.label.replace(/^\W+\s*/u, '')).join(' · ');
    tg.setAttribute('aria-haspopup', 'true'); tg.setAttribute('aria-expanded', 'false'); pop.hidden = true;
    tg.onclick = e => { e.stopPropagation(); const open = pop.hidden; closeActionMenus(); pop.hidden = !open; tg.setAttribute('aria-expanded', String(open)); };
    for (const a of inMenu) pop.append(button(a));
    wrap.append(tg, pop); box.append(wrap);
  }
  holder.replaceChildren(box);
}
const ACTIONS_IN_VIEW = new Set(['focus', 'interrupt', 'close', 'reopen', 'resume', 'takeover']);
function closeActionMenus() { for (const p of document.querySelectorAll('.ampop')) { p.hidden = true; const t = p.previousElementSibling; if (t) t.setAttribute('aria-expanded', 'false'); } }
document.addEventListener('click', e => { if (!e.target.closest || !e.target.closest('.amenu')) closeActionMenus(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.querySelector('.ampop:not([hidden])')) { closeActionMenus(); e.stopPropagation(); } }, true);
const actionCtx = it => ({ noTab: noTab.has(it.key), canWrite, remote: !!REMOTE, handoffAuto: handoffOf(it.sessionId, data && data.handoffs).auto, team: teamOn() });

// ── Recherche dans les conversations ──
// Dès 3 caractères dans la recherche, le panneau de droite liste les passages des conversations (index plein
// texte côté serveur) ; la barre latérale continue de filtrer les sessions comme avant.
let findMode = false, findQ = '', findRes = null, findTimer = null, findSeq = 0;
function scheduleFind() {
  // Des filtres de tags seuls (« domaine:telephonie ») ne filtrent que la liste ; avec des mots (« domaine:telephonie sms »),
  // ils partent aussi au serveur, qui ne cherche les mots que dans les conversations portant ces tags.
  clearTimeout(findTimer); const full = $('q').value.trim().split(/\s+/).filter(t => t && !isStateToken(t) && !isBareFilter(t)).join(' '), words = full.split(/\s+/).filter(t => !isTagToken(t)).join(' ');
  const q = words.length < 3 ? '' : full;
  if (q.length < 3) { const was = findMode; findMode = false; findRes = null; findQ = ''; if (was) renderDetail(true); return; }
  findTimer = setTimeout(() => runFind(q), 350);
}
async function runFind(q) {
  const seq = ++findSeq;
  if (!findMode) { findMode = true; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false; findRes = null; findQ = q; renderDetail(true); }
  try {
    const r = await (await fetch('/api/find?q=' + encodeURIComponent(q), { cache:'no-store' })).json();
    if (seq !== findSeq) return;                   // une frappe plus récente a relancé la recherche
    findRes = r; findQ = q; if (findMode) renderDetail(true);
  } catch { if (seq === findSeq) say(T('recherche impossible', 'search failed')); }
}
// Surligne les mots cherchés, sans tenir compte des accents (le texte normalisé garde la longueur du texte).
function highlight(text, q) {
  const span = el('span'); const nt = norm(text);
  const toks = norm(q).split(/\s+/).filter(t => t.length >= 2);
  if (nt.length !== text.length || !toks.length) { span.textContent = text; return span; }
  const marks = [];
  for (const t of toks) { let i = nt.indexOf(t); while (i >= 0) { marks.push([i, i + t.length]); i = nt.indexOf(t, i + t.length); } }
  marks.sort((a, b) => a[0] - b[0]); let at = 0;
  for (const [s, e] of marks) { if (s < at) continue; span.append(text.slice(at, s), el('mark', null, text.slice(s, e))); at = e; }
  span.append(text.slice(at)); return span;
}
function snipEl(s, q) {
  const d = el('div', 'snip');
  d.append(el('span', 'who', (s.role === 'user' ? T('🧑 toi', '🧑 you') : '🤖 Claude') + (s.at ? ' · ' + new Date(s.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : '')), highlight(s.text, q));
  return d;
}
function renderFind() {
  detailKey = '__find__'; const main = $('main'); main.replaceChildren();
  main.append(el('div', 'dtitle', T('Dans les conversations — « ' + findQ + ' »', 'In conversations — "' + findQ + '"')));
  const r = findRes;
  if (!r) { main.append(el('div', 'meta', T('recherche…', 'searching…'))); return; }
  main.append(el('div', 'meta', T((r.sessions || 0) + ' session' + (r.sessions > 1 ? 's' : '') + ' · ' + (r.total || 0) + ' message' + (r.total > 1 ? 's' : '') + ' · ' + r.ms + ' ms · ' + r.indexed + ' transcripts indexés' + (r.indexing ? ' — indexation en cours, résultats partiels' : '') + (r.sessions > r.hits.length ? ' · ' + r.hits.length + ' plus récentes affichées' : ''), (r.sessions || 0) + ' session' + (r.sessions > 1 ? 's' : '') + ' · ' + (r.total || 0) + ' message' + (r.total > 1 ? 's' : '') + ' · ' + r.ms + ' ms · ' + r.indexed + ' transcripts indexed' + (r.indexing ? ' — indexing in progress, partial results' : '') + (r.sessions > r.hits.length ? ' · ' + r.hits.length + ' most recent shown' : ''))));
  if (!r.hits.length) { main.append(el('h2', null, T('Aucun message ne contient tous ces mots', 'No message contains all these words'))); return; }
  const box = el('div'); box.style.marginTop = '16px';
  for (const h of r.hits) {
    const it = byKey(h.sessionId); const st = it ? it.state : 'closed';
    const c = el('div', 'fhit ' + st + (it ? ' go' : ''));
    const t = el('div', 'ft'); t.append(el('span', 'dot'), el('span', null, (it ? label(it) : h.title) || h.sessionId.slice(0, 8)),
      el('span', 'n', h.count + ' message' + (h.count > 1 ? 's' : '') + ' · ' + LABEL[st] + (it ? '' : T(', hors liste', ', not in the list'))));
    if (!it && !h.title) t.children[1].textContent = T('session sans titre (lancement automatique) · ', 'untitled session (automatic launch) · ') + h.sessionId.slice(0, 8);
    if (it && it.hidden) t.children[1].append(el('span', 'tag hid', T('masquée', 'hidden')));
    c.append(t);
    if (h.cwd) c.append(el('div', 'meta', short(h.cwd)));
    for (const s of h.snippets) c.append(snipEl(s, findQ));
    if (it) { c.title = T('Ouvrir le détail de la session', 'Open the session details'); c.onclick = () => select(it.key, true); }
    else {
      const a = el('div', 'actions');
      const b1 = el('button', null, T('Rouvrir dans un nouvel onglet', 'Reopen in a new tab')); b1.onclick = () => reopen({ sessionId: h.sessionId, title: h.title });
      const fake = { sessionId: h.sessionId, cwd: h.cwd };
      const b2 = el('button', null, T('Copier la commande de reprise', 'Copy the resume command')); b2.title = resumeCmd(fake); b2.onclick = () => copyCmd(fake);
      a.append(b1, b2); c.append(a);
    }
    box.append(c);
  }
  main.append(box);
}

// ── Nouvelle session ──
// newFork : session source quand on part d'une session existante ({ sessionId, title, cwd }) — la nouvelle session reprend
// toute sa conversation (claude --resume <id> --fork-session, nouvel identifiant, la source n'est pas touchée).
// newPrefill : formulaire prérempli par une autre vue ({ title, prompt, tags, note? }) — « Reprendre en session » d'une livraison
// refusée, « ＋ » d'une entrée d'un message de passe (`note` : le bandeau qui dit d'où vient le message). Rien n'est lancé : on relit, on modifie, on choisit le dossier, puis « Lancer ».
let newStarters = [], loadStarters = () => {};   // amorces montrées pour le dossier choisi, et leur relecture
let newHost = '';   // poste où lancer (« Nouvelle session ») : '' = celui-ci, sinon un pair joignable
const hx = path => sx(newHost ? { machine: newHost } : null, path);
let newMode = false, launching = false, newFork = null, newPrefill = null, newCwd = null;   // newCwd : dossier imposé (« + Session ici » d'un worktree)
function openNew(fork = null, prefill = null, cwd = null) { newHost = ''; newFork = fork; newPrefill = prefill; newCwd = cwd; newTags = prefill ? prefill.tags.map(t => ({ ...t })) : forkTags(fork); findMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); newMode = true; setPane(true); renderList(); renderDetail(true); }
function closeNew() { if (newPrefill && newPrefill.draft) clearAttachments('new'); newMode = false; newPrefill = null; setPane(false); renderList(); renderDetail(true); }
// ── Brouillons : le formulaire enregistré sans être lancé (serveur : drafts.ts, gardé sur le poste) ──
// Rouvert, il préremplit tout ; « Lancer » refait les contrôles du lancement et supprime le brouillon s'il réussit.
function draftTitle(d) {
  const line = (d.prompt || '').split('\n').map(x => x.trim()).find(Boolean);
  return line ? (line.length > 90 ? line.slice(0, 90) + '…' : line) : d.forkFrom ? '⑂ ' + (d.forkTitle || d.forkFrom.slice(0, 8)) : T('(sans premier message)', '(no first message)');
}
const draftHay = d => [d.prompt, d.cwd, d.branch, d.forkTitle, ...d.tags.map(t => t.v)].join(' ');
function openDraft(d) {
  clearAttachments('new');
  attList('new').push(...d.attachments.map(a => ({ ...a, url: null })));
  const fork = d.forkFrom ? { sessionId: d.forkFrom, title: d.forkTitle, cwd: d.cwd } : null;
  openNew(fork, { title: draftTitle(d), prompt: d.prompt, tags: d.tags, draft: d });
}
async function saveDraft() {
  const cwd = $('nf-cwd'), pr = $('nf-prompt'), mo = $('nf-model'), br = $('nf-branch');
  if (!pr || launching) return;
  if (attBusy('new')) return say(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  if (!addNewTag()) return;
  const draft = newPrefill && newPrefill.draft;
  const body = { id: draft ? draft.id : '', cwd: cwd && !cwd.disabled && !newHost ? cwd.value : draft ? draft.cwd : '', prompt: pr.value, model: mo.value.trim(), branch: br.value.trim(),
    forkFrom: newFork ? newFork.sessionId : '', forkTitle: newFork ? newFork.title || '' : '', tags: newTags,
    attachments: attList('new').filter(a => a.path).map(a => ({ name: a.name, path: a.path, img: !!a.img, size: a.size || 0, pasted: a.pasted || 0 })) };
  launching = true; say(T('enregistrement du brouillon…', 'saving the draft…'));
  try {
    const r = await (await fetch('/api/draft-save', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) })).json();
    launching = false;
    if (r.error) return say(T('brouillon non enregistré : ', 'draft not saved: ') + r.error);
    clearAttachments('new'); say(draft ? T('brouillon mis à jour', 'draft updated') : T('brouillon enregistré — il t’attend en tête de liste', 'draft saved — it waits at the top of the list'));
    newPrefill = null; closeNew(); tick(); return;
  } catch { say(T('échec de la demande', 'request failed')); }
  launching = false;
}
async function deleteDraft() {
  const draft = newPrefill && newPrefill.draft; if (!draft || launching) return;
  if (!await ask(T('Supprimer ce brouillon ?\n\n', 'Delete this draft?\n\n') + draftTitle(draft), T('Supprimer', 'Delete'), true)) return;
  try {
    const r = await (await fetch('/api/draft-delete', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: draft.id }) })).json();
    say(r.removed ? T('brouillon supprimé', 'draft deleted') : T('brouillon déjà parti (lancé ou supprimé ailleurs)', 'draft already gone (launched or deleted elsewhere)'));
    closeNew(); tick();
  } catch { say(T('échec de la demande', 'request failed')); }
}

// ── Message à plusieurs sessions (✉) : même texte tapé dans chaque session cochée — seulement les inactives ou
// celles qui attendent une commande en arrière-plan (invite libre) ; le serveur revérifie chacune. ──
let bcMode = false, bcSending = false;
const bcPick = new Set();
const bcEligible = () => allItems().filter(it => it.kind === 'open' && !it.headless && (it.status === 'idle' || it.status === 'shell'));
function openBc() { findMode = false; newMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; wtMode = false; hostsMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); bcMode = true; setPane(true); renderList(); renderDetail(true); }
function closeBc() { bcMode = false; setPane(false); renderDetail(true); }
function renderBc() {
  detailKey = '__bc__'; const main = $('main'); main.replaceChildren();
  main.append(el('div', 'dtitle', T('Écrire à plusieurs sessions', 'Write to several sessions')),
              el('div', 'meta', T('Le même message est tapé dans chaque session cochée, comme « Répondre » : seulement si elle est inactive et son invite vide (sinon elle est sautée). Chaque envoi est journalisé.', 'The same message is typed into each ticked session, like "Reply": only if it is idle and its prompt is empty (otherwise it is skipped). Each send is logged.')));
  const f = el('div'); f.id = 'bcform';
  const tx = promptArea('bc-text'); tx.autocomplete = 'off'; tx.placeholder = T('ex. « rebase sur origin/master et dis-moi où tu en es »', 'e.g. "rebase on origin/master and tell me where you are"');
  const list = el('div', 'bclist'); list.id = 'bc-list';
  const quick = el('div', 'actions');
  const qa = el('button', null, T('Toutes', 'All')); qa.onclick = () => { bcEligible().forEach(it => bcPick.add(it.key)); fillBc(); };
  const qn = el('button', null, T('Aucune', 'None')); qn.onclick = () => { bcPick.clear(); fillBc(); };
  const qc = el('button', null, T('Celles qui peuvent se fermer', 'Those that can be closed')); qc.onclick = () => { bcPick.clear(); bcEligible().filter(closable).forEach(it => bcPick.add(it.key)); fillBc(); };
  quick.append(qa, qn, qc);
  // Commandes « / » : même menu que « Répondre » ; un raccourci pré-remplit le message (les sessions se cochent à part).
  slashAttach(tx, () => ({ pid: '', busy: false, many: true }));
  const scb = el('span', 'shortcuts'); quick.append(scb); shortcutBar(scb, '', c => { tx.value = c; growArea(tx); tx.focus(); });
  const go = el('button', 'primary', T('Envoyer', 'Send')); go.id = 'bc-go'; go.onclick = () => sendBc();
  const cancel = el('button', null, T('Fermer', 'Close')); cancel.onclick = () => closeBc();
  const acts = el('div', 'actions'); acts.append(go, cancel);
  const pick = el('div'); pick.append(quick, list);
  f.append(el('label', null, 'Message'), tx, el('label', null, T('Pièces jointes', 'Attachments')), attachBar('bc'), el('label', null, 'Sessions'), pick, acts, el('div', 'hint', T('Ctrl+Entrée envoie · Échap ferme', 'Ctrl+Enter sends · Esc closes')));
  main.append(f); fillBc(); tx.focus();
}
function fillBc() {
  const list = $('bc-list'); if (!list) return; list.replaceChildren();
  const el2 = bcEligible().sort((a, b) => b.since - a.since);
  for (const k of [...bcPick]) if (!el2.some(it => it.key === k)) bcPick.delete(k);
  if (!el2.length) { list.append(el('div', 'empty', T('Aucune session inactive pour l’instant.', 'No idle session for now.'))); }
  for (const it of el2) {
    const lab = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = bcPick.has(it.key); cb.onchange = () => cb.checked ? bcPick.add(it.key) : bcPick.delete(it.key);
    lab.append(cb, el('span', null, label(it)), el('span', 'rm', LABEL[it.state] + ' · ' + ago(data.now - it.since))); list.append(lab);
  }
  const go = $('bc-go'); if (go) go.textContent = T('Envoyer à ' + plural(bcPick.size, 'session', 'sessions'), 'Send to ' + plural(bcPick.size, 'session', 'sessions'));
  list.onchange = () => { if ($('bc-go')) $('bc-go').textContent = T('Envoyer à ' + plural(bcPick.size, 'session', 'sessions'), 'Send to ' + plural(bcPick.size, 'session', 'sessions')); };
}
async function sendBc(force = false) {
  const tx = $('bc-text'); if (!tx || bcSending) return;
  if (attBusy('bc')) return say(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  const text = withAttachments('bc', tx.value); const targets = bcEligible().filter(it => bcPick.has(it.key));
  if (!text) return say(T('message vide', 'empty message')); if (!targets.length) return say(T('aucune session cochée', 'no session ticked'));
  if (!force && !await ask(T('Taper « ' + text + ' » dans ' + plural(targets.length, 'session', 'sessions') + ' ?\n\n', 'Type "' + text + '" into ' + plural(targets.length, 'session', 'sessions') + '?\n\n') + targets.map(it => '• ' + label(it)).join('\n'), T('Taper', 'Type'))) return;
  bcSending = true; $('bc-go').disabled = true; say(T('envoi à ' + plural(targets.length, 'session', 'sessions') + '…', 'sending to ' + plural(targets.length, 'session', 'sessions') + '…'));
  try {
    const r = await (await fetch('/api/send-many', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ pids: targets.map(it => it.pid), text, force }) })).json();
    const unk = r.results.find(x => x.unknownCommand);
    if (unk && !force && await unknownAsk(unk.unknownCommand)) { bcSending = false; return sendBc(true); }
    const ok = r.results.filter(x => !x.error), ko = r.results.filter(x => x.error);
    say(T(plural(ok.length, 'envoi', 'envois'), plural(ok.length, 'send', 'sends')) + (ko.length ? T(' · ' + ko.length + ' sauté(s) : ', ' · ' + ko.length + ' skipped: ') + ko.map(x => (x.title || x.pid) + ' (' + x.error + ')').join(', ') : ''));
    if (!ko.length) { tx.value = ''; growArea(tx); bcPick.clear(); clearAttachments('bc'); }
  } catch { say(T('échec de la demande', 'request failed')); }
  bcSending = false; if ($('bc-go')) $('bc-go').disabled = false; tick();
}
// ── Tags choisis à la création : posés comme une correction à la main, avant le démarrage de la session ──
// Domaine et outil : listes fermées (/api/tag-vocab) ; sinon le mot devient une fonction (« Power Dial » → power-dial).
let newTags = [];
const isFonction = v => /^[a-z0-9]+(-[a-z0-9]+){0,4}$/.test(v) && v.length >= 3 && v.length <= 40;
// ── Amorces du formulaire « Nouvelle session » (newSession.starters de config.json, ou celle par défaut) : un bouton
// par commande — un skill, le plus souvent —, montré si elle existe sur le poste. Il la pose en tête du premier
// message ; le sujet se tape à la suite. ──
// Commande du poste pour une amorce : « /nom » tel quel, sinon celui d'un plugin (« /plugin:nom ») ; absente : null.
function starterCommand(names, command) {
  if (names.includes(command)) return command;
  return command.includes(':') ? null : names.find(n => n.endsWith(':' + command.slice(1))) || null;
}
// Amorces montrées pour le dossier choisi. `names` : commandes de ce dossier ; `onBase` : commandes des amorces
// « branche neuve » présentes sur la branche de base du dépôt. Une telle amorce est montrée dès que l'une des deux la
// connaît ; `needsBranch` : le dossier ne l'a pas, la session doit partir d'une branche neuve.
function startersShown(starters, names, onBase) {
  const out = [];
  for (const s of starters) {
    const here = starterCommand(names, s.command);
    if (here) out.push({ ...s, cmd: here, needsBranch: false });
    else if (s.newBranch && onBase.includes(s.command)) out.push({ ...s, cmd: s.command, needsBranch: true });
  }
  return out;
}
// Amorce qui exige une branche neuve et dont la commande ouvre le premier message ; sinon null.
function branchStarter(text, shown) {
  const t = text.replace(/^\s+/, '');
  return shown.find(s => s.needsBranch && (t === s.cmd || t.startsWith(s.cmd + ' ') || t.startsWith(s.cmd + '\n'))) || null;
}
// Nom de branche proposé d'après le sujet tapé après la commande : « feat/ » + ses premiers mots (sans accents,
// 5 mots et 40 caractères au plus) ; les arguments d'office de l'amorce n'en font pas partie. Sujet vide : ''.
function branchProposal(text, cmd, args = '') {
  let rest = text.replace(/^\s+/, '').slice(cmd.length).replace(/^ +/, '');
  if (args && rest.startsWith(args)) rest = rest.slice(args.length);
  const subject = rest.split('\n').find(l => l.trim()) || '';
  const words = subject.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [];
  let slug = '';
  for (const w of words.slice(0, 5)) { if ((slug + '-' + w).length > 40) break; slug = slug ? slug + '-' + w : w.slice(0, 40); }
  return slug ? 'feat/' + slug : '';
}
// ── Options d'une amorce (`options` de newSession.starters) : un groupe de boutons par option. Une valeur est un
// morceau de texte posé tel quel après la commande et ses arguments d'office. Rien n'est gardé en mémoire : le début
// du message est RELU à chaque fois, si bien qu'un brouillon rouvert ou un début retapé à l'identique se reprend. ──
// Rang de la valeur de départ de chaque option : celle que `default` nomme, sinon la première.
function optionDefaults(options) {
  return (options || []).map(o => Math.max(0, o.choices.findIndex(c => c.label === o.default)));
}
// Début du premier message : commande, arguments d'office, puis le morceau de la valeur de rang `picks[i]` de chaque
// option (morceau vide : rien). Finit par une espace, le sujet se tape à la suite.
function starterHead(cmd, args, options, picks) {
  return [cmd, args, ...(options || []).map((o, i) => (o.choices[picks[i]] || {}).text || '')].filter(Boolean).join(' ') + ' ';
}
// Relit ce début : { picks, rest } — le rang de la valeur lue pour chaque option, et le sujet qui suit. Une option
// dont aucun morceau ne se lit prend sa valeur au texte vide ; elle n'en a pas, ou les arguments d'office manquent :
// null (début retouché à la main).
function readHead(text, cmd, args, options) {
  const t = text.replace(/^\s+/, ''); let i = 0;
  const eat = w => {
    const e = i + w.length;
    if (!t.startsWith(w, i) || (e < t.length && t[e] !== ' ' && t[e] !== '\n')) return false;
    i = e; while (t[i] === ' ') i++; return true;
  };
  if (!eat(cmd) || (args && !eat(args))) return null;
  const picks = [];
  for (const o of options || []) {
    const byLength = o.choices.map((c, k) => k).filter(k => o.choices[k].text).sort((a, b) => o.choices[b].text.length - o.choices[a].text.length);
    let k = byLength.find(k => eat(o.choices[k].text));
    if (k === undefined) k = o.choices.findIndex(c => !c.text);
    if (k < 0) return null;
    picks.push(k);
  }
  return { picks, rest: t.slice(i) };
}
// Message sans le début d'une amorce à arguments ou à options (commande comprise), quand il se relit : changer
// d'amorce n'en laisse rien derrière la nouvelle. Aucune ne se relit : le message tel quel.
function dropHead(text, shown) {
  for (const s of shown) {
    if (!s.args && !(s.options || []).length) continue;
    const r = readHead(text, s.cmd, s.args || '', s.options);
    if (r) return r.rest;
  }
  return text;
}
// Amorce à options dont la commande ouvre le message ; sinon null.
function optionStarter(text, shown) {
  const t = text.replace(/^\s+/, '');
  return shown.find(s => (s.options || []).length && (t === s.cmd || t.startsWith(s.cmd + ' ') || t.startsWith(s.cmd + '\n'))) || null;
}
// `others` : commandes des autres amorces — celle déjà en tête est remplacée, pas empilée.
function withCommand(text, cmd, others = [], args = '') {
  const has = (t, c) => t === c || t.startsWith(c + ' ') || t.startsWith(c + '\n');
  let t = text.replace(/^\s+/, '');
  if (has(t, cmd)) return t;
  const old = others.find(c => has(t, c)); if (old) t = t.slice(old.length).replace(/^ +/, '');
  return cmd + ' ' + (args ? args + ' ' : '') + t;
}
// Une session dérivée repart du même sujet : ses domaine / outil / fonction sont proposés (retirables d'un clic).
const forkTags = fork => fork && fork.tags ? fork.tags.filter(t => TAG_EDITABLE.includes(t.axis)).map(t => ({ axis: t.axis, v: t.v })).slice(0, 8) : [];
function parseNewTag(text, vocab) {
  const s = text.trim(); if (!s) return null;
  const m = /^(domaine|outil|fonction)\s*:\s*(.+)$/i.exec(s);
  const axis = m ? m[1].toLowerCase() : null, raw = m ? m[2].trim() : s;
  const lists = { domaine: vocab.domaines || [], outil: vocab.outils || [] };
  for (const a of ['domaine', 'outil']) {
    if (axis && axis !== a) continue;
    const v = lists[a].find(x => tagSlug(x) === tagSlug(raw)); if (v) return { axis: a, v };
    if (axis) return { error: T(a + ' hors liste : ' + raw, a + ' not in the list: ' + raw) };
  }
  const f = tagSlug(raw);
  return isFonction(f) ? { axis: 'fonction', v: f } : { error: T('fonction : 1 à 5 mots, 3 à 40 caractères', 'fonction: 1 to 5 words, 3 to 40 characters') };
}
function addNewTag() {
  const ti = $('nf-tag'); if (!ti) return true;
  const t = parseNewTag(ti.value, tagVocab || {}); if (!t) return true;
  if (t.error) { say(t.error); return false; }
  if (!newTags.some(x => x.axis === t.axis && x.v === t.v)) { if (newTags.length >= 8) { say(T('8 tags au plus', '8 tags at most')); return false; } newTags.push(t); }
  ti.value = ''; drawNewTags(); return true;
}
function drawNewTags() {
  const box = $('nf-tags'), ti = $('nf-tag'); if (!box || !ti) return;
  box.replaceChildren();
  for (const t of newTags) {
    const c = el('span', 'chip ' + t.axis, t.v + ' ×'); c.title = T(t.axis + ' : ' + t.v + '\nclic : retirer', t.axis + ': ' + t.v + '\nclick: remove');
    c.onclick = () => { newTags = newTags.filter(x => x !== t); drawNewTags(); ti.focus(); };
    box.append(c);
  }
  box.append(ti);
  ti.placeholder = newTags.length ? '' : T('facultatif — ex. Téléphonie, contact-center, power-dial', 'optional — e.g. Téléphonie, contact-center, power-dial');
}
function newTagOptions(dl) {
  const v = tagVocab || {}, used = new Set(newTags.map(t => t.axis + ':' + t.v)), fn = new Map();
  for (const it of allItems()) for (const t of it.tags || []) if (t.axis === 'fonction' && isFonction(t.v)) fn.set(t.v, (fn.get(t.v) || 0) + 1);
  const opts = [...(v.domaines || []).map(x => ['domaine', x]), ...(v.outils || []).map(x => ['outil', x]),
                ...[...fn].sort((a, b) => b[1] - a[1]).slice(0, 300).map(([x]) => ['fonction', x])];
  dl.replaceChildren();
  for (const [a, x] of opts) { if (used.has(a + ':' + x)) continue; const o = el('option'); o.value = a + ':' + x; dl.append(o); }
}
function renderNew() {
  detailKey = '__new__'; const main = $('main'); main.replaceChildren();
  const fork = newFork, draft = newPrefill && newPrefill.draft;
  if (draft) main.append(el('div', 'dtitle', T('Brouillon — ', 'Draft — ') + newPrefill.title),
                         el('div', 'meta', T('Enregistré il y a ' + ago(Date.now() - draft.updatedAt) + '. Rien n’est lancé tant que tu ne cliques pas « Lancer » : la session s’ouvre alors dans un nouvel onglet de Windows Terminal et le brouillon disparaît.', 'Saved ' + ago(Date.now() - draft.updatedAt) + ' ago. Nothing is launched until you click "Launch": the session then opens in a new Windows Terminal tab and the draft goes away.')));
  else main.append(el('div', 'dtitle', T(fork ? 'Nouvelle session à partir de « ' + (fork.title || fork.sessionId.slice(0, 8)) + ' »' : newPrefill ? 'Nouvelle session — ' + newPrefill.title : 'Nouvelle session', fork ? 'New session from "' + (fork.title || fork.sessionId.slice(0, 8)) + '"' : newPrefill ? 'New session — ' + newPrefill.title : 'New session')),
              el('div', 'meta', T('S’ouvre dans un nouvel onglet de la fenêtre Windows Terminal la plus récente, puis apparaît dans la liste.', 'Opens in a new tab of the most recent Windows Terminal window, then appears in the list.')));
  if (fork) main.append(el('div', 'banner', T('La nouvelle session repart de TOUTE la conversation de « ' + (fork.title || fork.sessionId) + ' » (claude --resume ' + fork.sessionId.slice(0, 8) + '… --fork-session) : elle a son propre identifiant, la session d’origine continue de son côté sans rien voir de la suite. Le contexte hérité compte dans la fenêtre de la nouvelle session.', 'The new session starts from the WHOLE conversation of "' + (fork.title || fork.sessionId) + '" (claude --resume ' + fork.sessionId.slice(0, 8) + '… --fork-session): it has its own id, the original session goes on by itself without seeing what follows. The inherited context counts in the context window of the new session.')));
  const f = el('div'); f.id = 'newform';
  const cwd = el('select'); cwd.id = 'nf-cwd'; cwd.append(el('option', null, T('chargement des dossiers…', 'loading folders…'))); cwd.disabled = true;
  // Poste où lancer : celui-ci, ou un autre poste du propriétaire qui répond (relais du serveur). Dossiers, amorces et
  // approbation sont alors ceux de CE poste-là. Une dérivation reste ici : la conversation source ne vit que sur son poste.
  const hosts = fork ? [] : newHosts(data && data.peers);
  if (!hosts.includes(newHost)) newHost = '';
  const host = el('select'); host.id = 'nf-host';
  // Chaque poste avec la consommation hebdomadaire du compte connecté LÀ-BAS (lue à l'ouverture du formulaire).
  const now = (data && data.now) || Date.now(), peerQuota = h => hostQuota(hostOf({ machine: h }, data).quota, now);
  for (const [v, lab] of [['', hostLabel(T('Ce poste', 'This machine'), hostQuota(data && data.quota, now))], ...hosts.map(h => [h, hostLabel('🖧 ' + h, peerQuota(h))])]) { const o = el('option', null, lab); o.value = v; host.append(o); }
  host.title = T('Le pourcentage est la part du quota hebdomadaire déjà consommée par le compte connecté sur ce poste.', 'The percentage is the share of the weekly quota already used by the account signed in on that machine.');
  host.value = newHost;
  const hostHint = el('div', 'hint', T('Sur un autre poste : la session s’ouvre dans un onglet de terminal LÀ-BAS, dans un dossier que ce poste propose, avec son compte et son quota. Les pièces jointes y sont recopiées au lancement ; les brouillons restent sur ce poste-ci.', 'On another machine: the session opens in a terminal tab THERE, in a folder that machine offers, with its account and its quota. Attachments are copied there at launch; drafts stay on this machine.'));
  if (newPrefill && !draft) main.append(el('div', 'banner', newPrefill.note || T('Premier message prérempli par le lanceur : relis-le, ajuste-le, choisis le dossier du dépôt concerné, puis « Lancer ». Rien n’est lancé ni mergé d’ici.', 'First message prefilled by the launcher: read it, adjust it, choose the folder of the repository concerned, then "Launch". Nothing is launched or merged from here.')));
  const pr = el('textarea'); pr.id = 'nf-prompt'; pr.maxLength = 20000; pr.spellcheck = true;
  if (newPrefill) { pr.value = newPrefill.prompt; pr.rows = 8; }
  if (draft && draft.attachments.length && Date.now() - draft.updatedAt > 25 * 864e5) say(T('brouillon de plus de 25 jours : ses pièces jointes sont purgées du poste au bout de 30', 'draft older than 25 days: its attachments are purged from the machine after 30'));
  pr.placeholder = T('Facultatif — ex. « /cadrage HD-123456 » ou « regarde pourquoi … »', 'Optional — e.g. "/code-review" or "look at why …"');
  // Amorces : un bouton par commande présente sur le poste (/api/commands sans session : commandes + amorces).
  const startBox = el('div', 'hint nf-starters'); startBox.hidden = true;
  // Options de l'amorce dont la commande ouvre le message : un groupe de boutons par option, relu du message à
  // chaque frappe. Début retouché à la main : aucun bouton actif, et un clic n'écrit rien.
  const optBox = el('div', 'nf-opts'); optBox.hidden = true;
  const drawOptions = () => {
    const s = optionStarter(pr.value, newStarters);
    optBox.replaceChildren(); optBox.hidden = !s;
    if (!s) return;
    const read = () => readHead(pr.value, s.cmd, s.args || '', s.options), r = read();
    s.options.forEach((o, i) => {
      const g = el('div', 'nf-seg'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', o.label);
      o.choices.forEach((c, k) => {
        const on = !!r && r.picks[i] === k, b = el('button', on ? 'sel' : null, c.label); b.type = 'button';
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.title = c.text ? T('Pose « ' + c.text + ' » après ' + s.cmd, 'Puts "' + c.text + '" after ' + s.cmd) : T('Ne pose rien : ' + s.cmd + ' décide', 'Puts nothing: ' + s.cmd + ' decides');
        b.onclick = () => {
          const now = read();
          if (!now) return say(T('début du message retouché à la main : efface-le puis reclique « ' + s.label + ' » pour reprendre les options', 'start of the message edited by hand: erase it, then click "' + s.label + '" again to use the options'));
          const picks = now.picks.slice(); picks[i] = k;
          pr.value = starterHead(s.cmd, s.args || '', s.options, picks) + now.rest; drawOptions(); pr.focus();
        };
        g.append(b);
      });
      const row = el('div', 'nf-opt'); row.append(el('span', 'nf-optl', o.label), g); optBox.append(row);
    });
    if (!r) optBox.append(el('div', 'hint', T('Début du message retouché à la main : les options ne le réécrivent plus.', 'Start of the message edited by hand: the options no longer rewrite it.')));
  };
  pr.addEventListener('input', drawOptions);
  // Relues à chaque changement de dossier (?cwd=) : une amorce « branche neuve » dépend du dépôt choisi.
  newStarters = [];
  loadStarters = () => {
    const dir = cwd.disabled ? '' : cwd.value, h = newHost;
    fetch(hx('/api/commands' + (dir ? '?cwd=' + encodeURIComponent(dir) : '')), { cache:'no-store' }).then(r => r.json()).then(r => {
      if (!newMode || !startBox.isConnected || newHost !== h || (cwd.disabled ? '' : cwd.value) !== dir) return;
      const found = startersShown(r.starters || [], (r.commands || []).map(c => c.name), r.branchStarters || []);
      newStarters = found; startBox.replaceChildren();
      for (const s of found) {
        const b = el('button', null, s.label); b.type = 'button';
        b.title = T('Commence le premier message par ' + s.cmd + (s.hint ? ' : ' + s.hint : '') + '. Tape le sujet à la suite.', 'Starts the first message with ' + s.cmd + (s.hint ? ': ' + s.hint : '') + '. Type the subject after it.')
          + (s.needsBranch ? T('\nLa commande vient du dépôt : la session part d’une branche neuve (nom proposé au lancement).', '\nThe command comes from the repository: the session starts on a new branch (name proposed at launch).') : '');
        // Le début d'une amorce déjà posée (arguments et options compris) part avec elle ; celui de la nouvelle porte ses valeurs de départ.
        b.onclick = () => { pr.value = withCommand(dropHead(pr.value, found), s.cmd, found.map(x => x.cmd), starterHead(s.cmd, s.args || '', s.options, optionDefaults(s.options)).slice(s.cmd.length).trim()); drawOptions(); pr.focus(); pr.setSelectionRange(pr.value.length, pr.value.length); };
        startBox.append(b);
      }
      startBox.hidden = !found.length; drawOptions();
    }).catch(() => {});
  };
  loadStarters();
  // Modèle : un groupe de boutons (un seul actif) plutôt qu'une liste ; « Autre… » ouvre la saisie libre pour un
  // identifiant complet (ex. claude-opus-5-5[1m]). Le champ #nf-model reste la valeur envoyée par launchNew.
  const mo = el('input'); mo.id = 'nf-model'; mo.autocomplete = 'off'; mo.spellcheck = false;
  mo.placeholder = T('identifiant complet — ex. claude-opus-5-5[1m]', 'full id — e.g. claude-opus-5-5[1m]'); mo.value = draft ? draft.model : localStorage.getItem('cc.newmodel') || '';
  // Modèles proposés : ceux de ui.models marqués `offer` (table du poste, ou table par défaut), avec leur coût relatif.
  const MODELS = [['', T('Par défaut', 'Default'), T('celui de ta config', 'the one in your config')],
    ...(ui().models || []).filter(e => e.offer !== false).map(e => [e.match, e.label + (e.cost !== 1 ? ' ' + costFactor(e.cost) : ''), modelBadge(e.match).title.split('\n').slice(1, -1).join('\n'), e])];
  const costNote = el('div', 'nf-cost'); costNote.hidden = true;
  const mg = el('div', 'nf-seg'); mg.setAttribute('role', 'radiogroup'); mg.setAttribute('aria-label', T('Modèle', 'Model'));
  const segs = [];
  const pickModel = (key, focus) => {
    const other = key === '*';
    if (!other) mo.value = key; else if (MODELS.some(([k]) => k && k === mo.value)) mo.value = '';   // « Autre… » part d'un champ vide
    for (const b of segs) { const on = b.dataset.k === key; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; }
    mo.hidden = !other; if (other && focus) mo.focus();
    // Modèle plus cher que la référence : le dire au moment du choix (« Autre… » : d'après l'identifiant saisi).
    const c = modelCost(mo.value);
    costNote.hidden = !(c && c.cost >= 1.2);
    if (!costNote.hidden) costNote.textContent = T('💰 ' + c.label + ' coûte ' + costFactor(c.cost) + ' par rapport à ' + costRef() + ' — et épuise le quota ' + costFactor(c.cost) + ' plus vite. À réserver aux tâches qui le justifient.', '💰 ' + c.label + ' costs ' + costFactor(c.cost) + ' compared with ' + costRef() + ' — and uses up the quota ' + costFactor(c.cost) + ' faster. Keep it for tasks that need it.');
  };
  mo.addEventListener('input', () => { const c = modelCost(mo.value); costNote.hidden = !(c && c.cost >= 1.2); if (!costNote.hidden) costNote.textContent = T('💰 ' + c.label + ' coûte ' + costFactor(c.cost) + ' par rapport à ' + costRef() + '.', '💰 ' + c.label + ' costs ' + costFactor(c.cost) + ' compared with ' + costRef() + '.'); });
  for (const [k, lab, tip, e] of [...MODELS, ['*', T('Autre…', 'Other…'), T('saisir un identifiant de modèle complet', 'type a full model id')]]) {
    const b = el('button', e && e.cost >= 1.2 ? 'pricey' : null, lab); b.type = 'button'; b.dataset.k = k; b.setAttribute('role', 'radio'); if (tip) b.title = tip;
    b.onclick = () => pickModel(k, true);
    b.onkeydown = e => {                                    // flèches : comme un groupe de radios
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return; e.preventDefault(); const n = segs[(segs.indexOf(b) + d + segs.length) % segs.length]; pickModel(n.dataset.k, false); n.focus();
    };
    segs.push(b); mg.append(b);
  }
  pickModel(MODELS.some(([k]) => k === mo.value) ? mo.value : '*', false);
  const mbox = el('div', 'nf-model'); mbox.append(mg, mo, costNote);
  const br = el('input'); br.id = 'nf-branch'; br.autocomplete = 'off'; br.spellcheck = false;
  br.placeholder = T('facultatif — ex. feat/ma-branche : worktree neuf sur la branche principale', 'optional — e.g. feat/my-branch: new worktree on the main branch');
  if (draft) br.value = draft.branch;
  const tbox = el('div', 'nf-tags'); tbox.id = 'nf-tags';
  const ti = el('input'); ti.id = 'nf-tag'; ti.setAttribute('list', 'nf-tagopts'); ti.autocomplete = 'off'; ti.spellcheck = false;
  const tdl = el('datalist'); tdl.id = 'nf-tagopts';
  ti.onfocus = () => { loadTagVocab().then(() => newTagOptions(tdl)); };
  ti.onkeydown = e => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); if (addNewTag()) newTagOptions(tdl); }
    else if (e.key === 'Backspace' && !ti.value && newTags.length) { newTags.pop(); drawNewTags(); newTagOptions(tdl); }
  };
  // Choix dans la liste des propositions : ajouté tout de suite (Chrome : inputType « insertReplacementText » ou absent).
  ti.oninput = e => { if ((!e.inputType || e.inputType === 'insertReplacementText') && ti.value) { if (addNewTag()) newTagOptions(tdl); } };
  tbox.onclick = e => { if (e.target === tbox) ti.focus(); };
  tbox.append(ti);                   // drawNewTags le retrouve par son id et place les puces devant
  const go = el('button', 'primary', T('Lancer', 'Launch')); go.id = 'nf-go'; go.onclick = () => launchNew();
  const save = el('button', null, draft ? T('💾 Mettre à jour le brouillon', '💾 Update the draft') : T('💾 Enregistrer en brouillon', '💾 Save as draft')); save.id = 'nf-save';
  save.title = T('Garder ce formulaire sans lancer la session : il t’attend en tête de liste  ( Ctrl+S )', 'Keep this form without launching the session: it waits at the top of the list  ( Ctrl+S )');
  save.onclick = () => saveDraft();
  const cancel = el('button', null, draft ? T('Fermer', 'Close') : T('Annuler', 'Cancel')); cancel.onclick = () => closeNew();
  const acts = el('div', 'actions'); acts.append(go, save, cancel);
  if (draft) { const del = el('button', 'danger', T('Supprimer le brouillon', 'Delete the draft')); del.onclick = () => deleteDraft(); acts.append(del); }
  const trust = el('div', 'hint warn'); trust.id = 'nf-trust'; trust.hidden = true;
  const acctWarn = el('div', 'hint warn'); acctWarn.id = 'nf-acct'; acctWarn.hidden = true;
  br.addEventListener('input', () => trustHint());
  if (hosts.length) f.append(el('label', null, T('Poste', 'Machine')), host, hostHint);
  f.append(el('label', null, T('Dossier', 'Folder')), cwd, trust, acctWarn,
           el('div', 'hint', T('Dossiers où une session a tourné récemment, plus ceux déclarés (★) dans newSession.folders de ~/.claude/sessions-desk/config.json — un dossier absent s’y ajoute.', 'Folders where a session ran recently, plus those declared (★) in newSession.folders of ~/.claude/sessions-desk/config.json — add a missing folder there.')),
           el('label', null, T('Premier message', 'First message')), pr, startBox, optBox,
           el('div', 'hint', T('Envoyé tel quel à la session dès son démarrage. Vide : la session attend ta première demande.', 'Sent as is to the session as soon as it starts. Empty: the session waits for your first request.')),
           el('label', null, T('Pièces jointes', 'Attachments')), attachBar('new'),
           el('label', null, 'Tags'), tbox, tdl,
           el('div', 'hint', T('Entrée ajoute · clic sur un tag le retire. Domaine et outil : listes fermées ; sinon le mot devient une fonction (power-dial). Posés comme une correction à la main : l’étiqueteur ne les retire jamais.', 'Enter adds · click a tag to remove it. Domain and tool: fixed lists; otherwise the word becomes a function (power-dial). Set as a manual correction: the tagger never removes them.')),
           el('label', null, T('Modèle', 'Model')), mbox,
           el('label', null, T('Branche neuve', 'New branch')), br,
           el('div', 'hint', T('Remplie : l’onglet récupère la branche principale du dépôt (origin/master, sinon origin/main), crée la branche dans un worktree neuf (.claude\\worktrees\\<dernier segment>) et y lance la session, au même sous-dossier. Vide : session dans le dossier choisi.', 'Filled: the tab fetches the repository’s main branch (origin/master, else origin/main), creates the branch in a new worktree (.claude\\worktrees\\<last segment>) and starts the session there, in the same subfolder. Empty: session in the chosen folder.')),
           acts, el('div', 'hint', T('Ctrl+Entrée lance · Ctrl+S enregistre en brouillon · Échap annule', 'Ctrl+Enter launches · Ctrl+S saves as draft · Esc cancels')));
  main.append(f); drawNewTags(); loadTagVocab(); pr.focus();
  // Dossiers du poste choisi : relus à chaque changement de poste ; une réponse arrivée après un autre choix est ignorée.
  const loadFolders = () => { const h = newHost; fetch(hx('/api/folders'), { cache:'no-store' }).then(r => r.json()).then(r => {
    if (!newMode || !cwd.isConnected || newHost !== h) return;
    cwd.replaceChildren(); const last = localStorage.getItem('cc.newcwd' + (h ? ':' + h : ''));
    cwd.dataset.account = r.account || '';                // compte connecté sur le poste choisi (serveur : /api/folders)
    if (r.error) { cwd.append(el('option', null, r.error)); return; }   // poste injoignable entre-temps : dit, rien à lancer
    // Dossier déclaré (newSession.folders de config.json) sans session récente : ni date ni compte, juste « déclaré ».
    for (const d of r.folders || []) {
      const info = d.count ? T('   —   il y a ' + ago(Date.now() - d.last), '   —   ' + ago(Date.now() - d.last) + ' ago') + ' · ' + d.count + ' session' + (d.count > 1 ? 's' : '') : '   —   ' + T('déclaré', 'declared');
      // Dossier non approuvé dans Claude Code (untrusted) : le serveur refuse d'y lancer sans branche neuve.
      const warn = d.untrusted ? '   ·   ⚠ ' + T('non approuvé dans Claude Code', 'not trusted in Claude Code') : '';
      const o = el('option', null, (d.declared ? '★ ' : '') + (short(d.path) || d.path) + info + warn); o.value = d.path;
      if (d.untrusted) o.dataset.untrusted = '1';
      if (d.branchUntrusted) o.dataset.branchUntrusted = '1';
      if (d.expects) o.dataset.expects = d.expects;
      o.title = d.path + (d.expects ? T('\nCompte attendu : ', '\nExpected account: ') + d.expects + ' (newSession.accounts)' : '') + (d.declared ? T('\nDéclaré dans config.json (newSession.folders)', '\nDeclared in config.json (newSession.folders)') : '') + (d.untrusted ? '\n' + untrustedHint() : ''); cwd.append(o);
    }
    cwd.onchange = () => { trustHint(); loadStarters(); };
    // Worktree choisi dans l'écran 🌿 sans être dans la liste : ajouté en tête (le serveur le reconnaît, worktrees.ts).
    if (!h && newCwd && ![...cwd.options].some(o => o.value.toLowerCase() === newCwd.replace(/\\+$/, '').toLowerCase())) {
      const wt = wtData && (wtData.repos || []).flatMap(r => r.worktrees || []).find(w => w.path.toLowerCase() === newCwd.toLowerCase());
      const o = el('option', null, '🌿 ' + (short(newCwd) || newCwd) + (wt && wt.untrusted ? '   ·   ⚠ ' + T('non approuvé dans Claude Code', 'not trusted in Claude Code') : '')); o.value = newCwd;
      o.title = newCwd + (wt && wt.untrusted ? '\n' + untrustedHint() : ''); if (wt && wt.untrusted) o.dataset.untrusted = '1'; if (wt && wt.branchUntrusted) o.dataset.branchUntrusted = '1'; cwd.prepend(o);
    }
    if (!cwd.options.length) { cwd.append(el('option', null, T('aucun dossier récent trouvé', 'no recent folder found'))); return; }
    const from = h ? '' : newCwd || (draft && draft.cwd ? draft.cwd : fork && fork.cwd ? fork.cwd : '');
    const want = from ? from.replace(/\\+$/, '').toLowerCase() : null, same = want && [...cwd.options].find(o => o.value.toLowerCase() === want);
    if (same) cwd.value = same.value;
    else if (draft && draft.cwd) say(T('le dossier du brouillon n’est plus proposé (' + (short(draft.cwd) || draft.cwd) + ') : choisis-en un autre', 'the draft’s folder is no longer offered (' + (short(draft.cwd) || draft.cwd) + '): choose another one'));
    else if (last && [...cwd.options].some(o => o.value === last)) cwd.value = last;
    cwd.disabled = false; trustHint(); loadStarters();
  }).catch(() => { if (cwd.isConnected && newHost === h) cwd.replaceChildren(el('option', null, T('liste des dossiers indisponible', 'folder list unavailable'))); }); };
  host.onchange = () => {
    newHost = host.value;
    cwd.disabled = true; cwd.replaceChildren(el('option', null, T('chargement des dossiers…', 'loading folders…'))); trustHint(); loadStarters(); loadFolders();
  };
  loadFolders();
}
// Approbation des dossiers par Claude Code (/api/folders → untrusted ; serveur : trust.ts). Une session lancée dans un
// dossier non approuvé attendrait, sans rien montrer ici, la question « Do you trust the files in this folder? ». Sans
// branche, le serveur refuse ; avec une branche neuve, le worktree créé n'est approuvé que par son dépôt principal :
// on ne prévient que l'onglet posera la question que si ce dépôt ne l'est pas (branchUntrusted).
function untrustedHint() { return T('⚠ Dossier non approuvé dans Claude Code : une session lancée ici resterait bloquée sur la question d’approbation, sans rien afficher sur cette page. Lance une fois « claude » dans ce dossier et accepte, ou choisis un dossier approuvé.', '⚠ Folder not trusted in Claude Code: a session started here would wait on the trust question, showing nothing on this page. Run “claude” once in this folder and accept, or choose a trusted folder.'); }
function trustHintText(branch, untrusted, branchUntrusted) {
  if (branch) return branchUntrusted ? T('⚠ Branche neuve : le dépôt principal n’est pas approuvé dans Claude Code, qui demandera donc d’approuver le worktree créé — réponds dans l’onglet, sinon la session reste bloquée sans apparaître ici.', '⚠ New branch: the main repository is not trusted in Claude Code, which will therefore ask to trust the new worktree — answer in the tab, or the session stays stuck without showing up here.') : '';
  return untrusted ? untrustedHint() : '';
}
// COMPTE ATTENDU dans un dossier (`newSession.accounts` de config.json ; /api/folders → `expects` par dossier et
// `account`, le compte connecté sur le poste choisi). Rien n'est empêché : le formulaire prévient, et le lancement
// demande confirmation. accountMismatch est PURE (testée) : (compte attendu, compte connecté) → '' ou l'avertissement.
function accountMismatch(expects, signedIn) {
  if (!expects || String(expects).toLowerCase() === String(signedIn || '').toLowerCase()) return '';
  return T('⚠ Ce dossier attend le compte ' + expects + ' ; ' + (signedIn ? 'le compte connecté est ' + signedIn : 'aucun compte connecté n’est connu') + '.',
    '⚠ This folder expects the account ' + expects + '; ' + (signedIn ? 'the signed-in account is ' + signedIn : 'no signed-in account is known') + '.');
}
const newMismatch = () => { const cwd = $('nf-cwd'), o = cwd && !cwd.disabled && cwd.selectedOptions && cwd.selectedOptions[0]; return o ? { expects: o.dataset.expects || '', text: accountMismatch(o.dataset.expects, cwd.dataset.account) } : { expects: '', text: '' }; };
function trustHint() {
  const h = $('nf-trust'), cwd = $('nf-cwd'), br = $('nf-branch'); if (!h || !cwd) return;
  { const a = $('nf-acct'), m = newMismatch();
    if (a) { a.hidden = !m.text; a.replaceChildren(m.text);
      if (m.text && !newHost && canWrite && !REMOTE) { const b = el('button', null, T('Passer sur ce compte…', 'Switch to this account…')); b.type = 'button'; b.title = accountTip(m.expects); b.onclick = () => void accountLogin(m.expects); a.append(' ', b); } } }
  const o = cwd.selectedOptions && cwd.selectedOptions[0];
  const text = trustHintText(!!(br && br.value.trim()), !!(o && o.dataset.untrusted), !!(o && o.dataset.branchUntrusted));
  h.hidden = !text; h.textContent = text;
}
async function launchNew() {
  const cwd = $('nf-cwd'), pr = $('nf-prompt'), mo = $('nf-model'), br = $('nf-branch');
  if (!cwd || cwd.disabled || launching) return;
  if (attBusy('new')) return say(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  // Premier message : passé par fichier au lancement (pas tapé) — les retours à la ligne y sont gardés, pièces en fin.
  let refs = withAttachments('new', '');
  const far = newHost, draft = newPrefill && newPrefill.draft;
  if (!addNewTag()) return;          // un tag tapé mais pas encore validé part avec la session — ou bloque s'il est invalide
  // Amorce « branche neuve » sans branche : on propose un nom d'après le sujet, à relire avant de relancer.
  const needs = br && !br.value.trim() ? branchStarter(pr.value, newStarters) : null;
  if (needs) {
    // Le début posé par l'amorce (arguments d'office, options) n'est pas le sujet.
    const head = readHead(pr.value, needs.cmd, needs.args || '', needs.options);
    br.value = head ? branchProposal(needs.cmd + ' ' + head.rest, needs.cmd) : branchProposal(pr.value, needs.cmd, needs.args || ''); br.focus(); trustHint();
    return say(br.value ? T(needs.cmd + ' part d’une branche neuve : nom proposé « ' + br.value + ' » — ajuste-le puis relance', needs.cmd + ' starts on a new branch: proposed name "' + br.value + '" — adjust it, then launch again')
      : T(needs.cmd + ' part d’une branche neuve : donne-lui un nom', needs.cmd + ' starts on a new branch: give it a name'));
  }
  { const m = newMismatch();                               // mauvais compte : on le dit avant, rien ne part sans un oui
    if (m.text && !await ask(T('Lancer sous un autre compte que celui attendu ?', 'Launch under another account than the expected one?') + '\n\n' + m.text.replace(/^⚠ /, '')
      + T('\nLa session consommera le quota du compte connecté.', '\nThe session will use the quota of the signed-in account.'), T('Lancer quand même', 'Launch anyway'))) return; }
  launching = true; $('nf-go').disabled = true; say(T('lancement d’une nouvelle session…', 'starting a new session…'));
  try {
    // Autre poste : les pièces jointes y sont d'abord recopiées par le serveur, et le message cite leur chemin là-bas.
    if (far && refs) {
      say(T('copie des pièces jointes vers « ' + far + ' »…', 'copying the attachments to "' + far + '"…'));
      const a = await (await fetch(hx('/api/attach'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ paths: attList('new').filter(x => x.path).map(x => x.path) }) })).json();
      if (!Array.isArray(a.files)) { say(T('non lancée : ', 'not launched: ') + (a.error || T('pièces jointes non recopiées', 'attachments not copied'))); launching = false; $('nf-go').disabled = false; return; }
      refs = farRefs(refs, a.files);
    }
    const prompt = [pr.value.trim(), refs].filter(Boolean).join('\n\n');
    const r = await (await fetch(hx('/api/new'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(newBody(far, { cwd: cwd.value, prompt, model: mo.value.trim(), branch: br.value.trim(), forkFrom: newFork ? newFork.sessionId : '', tags: newTags, draftId: draft ? draft.id : '' })) })).json();
    if (r.error) say(T('non lancée : ', 'not launched: ') + r.error);
    else { clearAttachments('new'); localStorage.setItem('cc.newcwd' + (far ? ':' + far : ''), cwd.value); localStorage.setItem('cc.newmodel', mo.value.trim());
      // Brouillon lancé sur un autre poste : il a servi, mais c'est ce poste-ci qui le garde — retiré d'ici.
      if (far && draft) await fetch('/api/draft-delete', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: draft.id }) }).catch(() => {});
      if (draft) tick(); const wt = !!br.value.trim(); launching = false; closeNew();
      // La page va à la nouvelle session : sélectionnée tout de suite, gardée (pas « disparue ») le temps qu'elle apparaisse.
      if (r.sessionId) { relaunching = { key: r.sessionId, until: Date.now() + (wt ? 180000 : 90000), at: Date.now(), fresh: true, wt }; select(r.sessionId); }
      say(far ? T('lancée sur « ' + far + ' » — la page affiche la session dès qu’elle apparaît', 'launched on "' + far + '" — the page shows the session as soon as it appears')
        : wt ? T('onglet ouvert : création du worktree puis lancement — la page l’affiche dès qu’elle apparaît', 'tab opened: creating the worktree then launching — the page shows it as soon as it appears') : T('nouvel onglet ouvert — la page affiche la session dès qu’elle apparaît', 'new tab opened — the page shows the session as soon as it appears')); return; }
  } catch { say(T('échec de la demande', 'request failed')); }
  launching = false; if ($('nf-go')) $('nf-go').disabled = false;
}

// Largeur de la colonne « Derniers prompts » : glisser la poignée entre l'écran et la colonne, double-clic pour la
// largeur par défaut ; retenue d'une visite à l'autre (cc.promptw).
function promptResizer(split) {
  const w = +localStorage.getItem('cc.promptw'); if (w) split.style.setProperty('--promptw', w + 'px');
  const rz = el('div', 'vrz'); rz.title = T('Glisser pour élargir ou réduire les derniers prompts — double-clic : largeur par défaut', 'Drag to widen or narrow the recent prompts — double-click: default width');
  const clamp = x => Math.round(Math.max(220, Math.min(x, zpx(split.getBoundingClientRect().width) * 0.36)));   // même borne que max-width dans app.css
  rz.onpointerdown = e => {
    e.preventDefault(); rz.setPointerCapture(e.pointerId); rz.classList.add('drag'); document.body.style.userSelect = 'none';
    const move = ev => split.style.setProperty('--promptw', clamp(zpx(split.getBoundingClientRect().right - ev.clientX)) + 'px');
    const up = () => {
      rz.classList.remove('drag'); document.body.style.userSelect = ''; rz.removeEventListener('pointermove', move); rz.removeEventListener('pointerup', up);
      const v = parseInt(split.style.getPropertyValue('--promptw')); if (v) localStorage.setItem('cc.promptw', String(v));
    };
    rz.addEventListener('pointermove', move); rz.addEventListener('pointerup', up);
  };
  rz.ondblclick = () => { split.style.removeProperty('--promptw'); localStorage.removeItem('cc.promptw'); };
  return rz;
}

// Session lancée (ou relancée) mais pas encore dans la liste : un écran d'attente plutôt que la vue d'ensemble, le
// temps qu'elle apparaisse (quelques secondes, plus avec un worktree). Le compteur est mis à jour à chaque relecture.
function renderAwaiting(force) {
  const main = $('main'), w = relaunching;
  if (detailKey !== '__wait__' || force) {
    detailKey = '__wait__';
    const box = el('div', 'awaiting'), sp = el('span', 'spin');
    const t = el('div', 'awt', w.fresh ? T('Lancement de la nouvelle session…', 'Starting the new session…') : T('Relance de la session…', 'Restarting the session…'));
    const h = el('div', 'meta', w.wt ? T('Création du worktree puis démarrage de Claude dans le nouvel onglet — la page l’affiche dès qu’elle apparaît.', 'Creating the worktree then starting Claude in the new tab — the page shows it as soon as it appears.')
      : T('Démarrage de Claude dans le nouvel onglet — la page l’affiche dès qu’elle apparaît.', 'Starting Claude in the new tab — the page shows it as soon as it appears.'));
    const n = el('div', 'meta spinm'); n.id = 'awn';
    box.append(sp, t, h, n); main.replaceChildren(box);
    clearInterval(renderAwaiting.timer); renderAwaiting.timer = setInterval(() => { if (detailKey !== '__wait__') return clearInterval(renderAwaiting.timer); if (!awaitingRelaunch(selected)) { clearInterval(renderAwaiting.timer); renderDetail(true); } else awaitCount(); }, 1000);
  }
  awaitCount();
}
function awaitCount() { const n = $('awn'); if (n && relaunching) n.textContent = Math.round((Date.now() - relaunching.at) / 1000) + ' s'; }

// Un run (hd:, run:) ou une passe (pass:) vient d'une lecture à part : tant qu'elle n'a pas eu lieu, la clé n'est pas « disparue ».
const sourcePending = key => (/^(hd|run):/.test(key) && !runsRead && !launcherOff()) || (/^pass:/.test(key) && !autoData && !automationsOff());
function renderDetail(force) {
  spinPhase();
  keepDraft();   // avant tout re-rendu : la zone de réponse peut être recréée (ou quittée)
  syncRoute();
  $('newbtn').classList.toggle('on', newMode); $('bcbtn').classList.toggle('on', bcMode); $('boardbtn').classList.toggle('on', boardMode); $('mosbtn').classList.toggle('on', mosaicMode);
  document.body.classList.toggle('mosaic', mosaicMode); winAnnounce();
  $('launchbtn').classList.toggle('on', launchMode); $('deploybtn').classList.toggle('on', deployMode); $('wtbtn').classList.toggle('on', wtMode); $('hostsbtn').classList.toggle('on', hostsMode); $('chatsbtn').classList.toggle('on', chatsMode);
  { const sig = [selected || '', newMode, bcMode, boardMode, launchMode, deployMode, wtMode, hostsMode, chatsMode, mosaicMode, reviewMode].join('|');   // une session ou un écran vient de s'ouvrir : la colonne dépliée par-dessus se replie
    if (railPeek && railSig !== null && sig !== railSig) setPeek(false); railSig = sig; }
  $('morebtn').classList.toggle('on', bcMode || deployMode || wtMode || hostsMode);   // un écran du menu est ouvert : « ⋯ » le dit
  document.body.classList.toggle('finding', findMode);
  const mt = reviewMode ? T('Relecture du diff', 'Diff review') : mosaicMode ? T('Mosaïque', 'Mosaic') : launchMode ? T('Lanceur', 'Launcher') : deployMode ? T('Déploiements', 'Deployments') : wtMode ? T('Worktrees', 'Worktrees') : hostsMode ? T('Postes', 'Machines') : chatsMode ? T('Conversations Teams', 'Teams conversations') : boardMode ? T('Tableau par projet', 'Board by project') : newMode ? T('Nouvelle session', 'New session') : bcMode ? T('Message à plusieurs sessions', 'Message to several sessions') : findMode ? T('Recherche dans les conversations', 'Search in conversations') : null;
  if (mt) setMobileTitle(mt); else { const cur = selected && byKey(selected); cur ? setMobileTitle(label(cur), cur.look || cur.state) : setMobileTitle(T('Vue d’ensemble', 'Overview')); }
  if (launchMode) { if (detailKey !== '__launch__' || force) renderLauncher(); return; }   // rafraîchie par son propre minuteur (10 s)
  if (deployMode) { if (detailKey !== '__deploys__' || force) renderDeploys(); return; }   // redessinée à chaque relevé lu (30 s)
  if (reviewMode) { if (detailKey !== '__review__' || force) renderReview(); return; }   // redessinée à chaque lecture (liste, fichier) ; pas de minuteur
  if (wtMode) { if (detailKey !== '__worktrees__' || force) renderWorktrees(); return; }   // redessinée à chaque relevé qui change (5 s)
  if (hostsMode) { renderHosts(force); return; }   // suit l'état : redessinée quand ce qu'elle montre change
  if (chatsMode) { if (detailKey !== '__chats__' || force) renderChats(); return; }   // rafraîchie par son minuteur (30 s) et à chaque nouvelle liste
  if (mosaicMode) { renderMosaic(force); return; }
  if (boardMode) { renderBoard(force); return; }
  if (newMode) { if (detailKey !== '__new__' || force) renderNew(); return; }
  if (bcMode) { if (detailKey !== '__bc__' || force) renderBc(); return; }
  if (findMode) { if (detailKey !== '__find__' || force) renderFind(); return; }
  const main = $('main'); const it = selected && byKey(selected);
  if (!it && selected && awaitingRelaunch(selected)) return renderAwaiting(force);
  if (!it) {
    if (selected && data && closedData.days && !awaitingRelaunch(selected) && !sourcePending(selected)) { selected = null; sessionStorage.removeItem('cc.sel'); navReplace = true; syncRoute(); }   // session disparue : adresse corrigée, sans entrée
    if (detailKey !== '' || force) { detailKey = ''; main.replaceChildren(el('div', null), el('div', null)); main.firstChild.id = 'head'; main.lastChild.id = 'body'; }
    renderOverview(); return;
  }
  if (it.kind === 'run') return renderRunDetail(pickRun(it), force);
  if (it.kind === 'pass') return renderPassDetail(it, force);
  if (detailKey !== it.key || force) {
    detailKey = it.key; main.replaceChildren();
    // Bandeau collant (nom de la session + état « au travail ») : enfant direct de main, qui défile — dans #head,
    // il ne collerait que tant que l'en-tête est à l'écran.
    const stick = el('div'); stick.id = 'dstick';
    // Les actions sont sur la ligne du titre : #dsinfo (nom, état) est refait à chaque tour, #dacts survit (actionBar).
    const info = el('div'); info.id = 'dsinfo'; const acts = el('div'); acts.id = 'dacts'; stick.append(info, acts);
    const head = el('div'); head.id = 'head'; const body = el('div'); body.id = 'body'; main.append(stick, head, body);
    const term = isLive(it) && !it.headless;              // automate (claude -p) : pas de terminal
    if (term) { const dg = el('div'); dg.id = 'dialog'; body.append(dg); }
    // Zone de réponse : collée en bas de main (comme une messagerie), pour que l'historique commence juste sous
    // l'en-tête. Une ligne qui grandit avec le texte ; raccourcis et modèle derrière « ⋯ ».
    let compose = null;
    if (term) {
      compose = el('div'); compose.id = 'compose'; compose.classList.toggle('more', localStorage.getItem('cc.composemore') === '1');
      const box = el('div', 'sendbox'); const inp = promptArea('sendtext', 1);
      inp.dataset.key = it.key; inp.value = draftLoad(sessionStorage, it.key); inp.addEventListener('input', () => { keepDraft(); draftTell(it.key, inp.value); syncSendBtn(byKey(it.key) || it); });
      const btn = el('button', 'primary', T('Envoyer', 'Send')); btn.id = 'sendbtn'; btn.onclick = () => sendReply();
      // Autre poste : ni changement de modèle ni pièce jointe (le fichier serait posé ici, pas là-bas).
      if (it.kind === 'open') box.append(attachBar('reply:' + it.key));
      // ✎ : recopie la proposition dans la zone (comme Tab), là où il n'y a pas de clavier ; visible seulement zone vide.
      const ed = el('button', 'quick', '✎'); ed.id = 'sugedit'; ed.hidden = true; ed.type = 'button'; ed.setAttribute('aria-label', T('Modifier la proposition', 'Edit the suggestion'));
      ed.title = T('Recopie la proposition dans la zone de réponse pour l’ajuster  ( Tab ou p )', 'Copies the suggestion into the reply box to adjust it  ( Tab or p )'); ed.onclick = () => fillSuggestion();
      box.append(inp, btn, ed);
      for (const q of ['go', T('oui', 'yes'), T('non', 'no'), 'continue']) { const b = el('button', 'quick', q); b.title = T('Pré-remplit la réponse (n\'envoie pas)', 'Prefills the reply (does not send)'); b.onclick = () => { inp.value = q; growArea(inp); syncSendBtn(live()); inp.focus(); }; box.append(b); }
      // Commandes « / » : menu sous la zone, et boutons de raccourci (une commande toute faite, en un clic).
      const live = () => byKey(inp.dataset.key) || it;
      slashAttach(inp, () => ({ pid: cmdKey(live()), busy: live().status === 'busy', many: false, it: live() }));
      const tg = el('button', 'quick moretg', '⋯'); tg.type = 'button'; tg.title = T('Afficher ou masquer les commandes raccourcies et le choix du modèle', 'Show or hide the shortcut commands and the model picker');
      tg.onclick = () => { const on = compose.classList.toggle('more'); localStorage.setItem('cc.composemore', on ? '1' : '0'); };
      const extra = el('div', 'cextra'), sc = el('span', 'shortcuts'); extra.append(sc); if (it.kind === 'open') extra.append(modelPicker(live));
      box.append(tg, extra);
      tg.hidden = it.kind !== 'open';   // rien à déplier tant qu'aucun raccourci n'est arrivé
      Promise.resolve(shortcutBar(sc, cmdKey(it), c => sendShortcut(live(), c))).then(() => { if (sc.childElementCount) tg.hidden = false; }, () => {});
      const hint = el('div', 'hint'); hint.id = 'sendhint'; box.append(hint); compose.append(box);
      if (inp.value) requestAnimationFrame(() => growArea(inp));   // brouillon repris : la zone reprend sa hauteur (une fois dans la page)
    }
    const pr = el('div', 'prompts'); pr.id = 'prompts';
    if (it.headless && it.reply) { body.append(el('h2', null, T('Dernier message', 'Last message')), mdBody('reply', it.reply, it)); }
    if (term) {
      const split = el('div', 'split'), ct = el('div', 'cterm'), cp = el('div', 'cprompts');
      const pre = el('pre', null, '…'); pre.id = 'screen';
      if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (lastScreen != null && pre.clientWidth && +pre.dataset.w !== pre.clientWidth && !String(getSelection())) drawScreen(pre, lastScreen); }).observe(pre);
      // Deux vues du même panneau : l'écran (ce que le terminal affiche encore) ou la conversation complète (transcript).
      const vh = el('h2', 'viewtabs');
      for (const [v, t, h] of [['screen', [T('Écran', 'Screen'), T(' du terminal', ' of the terminal')], T('En direct, lecture seule : seulement ce que le terminal affiche encore', 'Live, read-only: only what the terminal still shows')], ['conv', [T('Conversation', 'Conversation'), T(' complète', ', in full')], T('Tout l’historique de la session, relu dans son transcript — défile jusqu’au premier message  ( h )', 'The whole session history, read from its transcript — scrolls back to the first message  ( h )')]]) {
        const b = el('button', 'vtab', t[0]);   // .wl : la fin du libellé, masquée sur écran étroit
        b.append(el('span', 'wl', t[1])); b.dataset.view = v; b.title = h; b.onclick = () => setConvView(v); vh.append(b);
      }
      // Colonne « Contexte » repliable : repliée, l'historique prend toute la largeur et la fiche de la session
      // revient dans l'en-tête (retenu : cc.prompts).
      const ptg = el('button', 'ptoggle', T('◧ contexte', '◧ context'));
      const showPrompts = on => { split.classList.toggle('noprompts', !on); ptg.classList.toggle('shown', on); ptg.title = on ? T('Replier la colonne de contexte (fiche de la session, prompts) : l’historique prend toute la largeur', 'Fold the context column (session sheet, prompts): the history takes the full width') : T('Afficher la colonne de contexte : fiche de la session et prompts', 'Show the context column: session sheet and prompts'); };
      ptg.onclick = () => { const on = split.classList.contains('noprompts'); localStorage.setItem('cc.prompts', on ? '1' : '0'); showPrompts(on); renderDetail(); };
      // Téléphone : colonne repliée tant qu'on ne l'a pas demandée — l'historique remplit l'écran entre l'en-tête et la zone de réponse.
      { const pv = localStorage.getItem('cc.prompts'); showPrompts(pv === null ? !NARROW.matches : pv !== '0'); } vh.append(ptg);
      const cs = el('div', 'ctxsess'); cs.id = 'ctxsess';
      const cw = el('div', 'ctxsess'); cw.id = 'ctxwait';
      const wt = el('span', null, T('En attente', 'Waiting for')), wn = el('span'); wn.id = 'ctxwn'; wt.append(wn);
      const pt = el('span', null, T('Derniers prompts', 'Recent prompts')); pt.id = 'ctxpt';
      const cr = el('div', 'ctxsess'); cr.id = 'ctxrecap';
      const rt = el('span', null, T('Résumé', 'Summary')), rn = el('span'); rn.id = 'ctxrn'; rt.append(rn);
      const cf = el('div', 'ctxsess'); cf.id = 'ctxfiles';
      const ft = el('span', null, T('Fichiers et livrables', 'Files and deliverables')), fn = el('span'); fn.id = 'ctxfn'; ft.append(fn);
      const ce = el('div', 'ctxsess'); ce.id = 'ctxsteps';
      const et = el('span', null, T('Étapes', 'Steps')), en = el('span'); en.id = 'ctxen'; et.append(en);
      ct.append(vh, pre, convPane()); cp.append(ctxSection('wait', wt, cw), ctxSection('recap', rt, cr), ctxSection('session', T('Session', 'Session'), cs), ctxSection('files', ft, cf), ctxSection('steps', et, ce), ctxSection('prompts', pt, pr));
      split.append(ct, promptResizer(split), cp); body.append(split);
    } else body.append(el('h2', null, T('Derniers prompts', 'Recent prompts')), pr);
    if (!term) body.append(el('h2', null, T('Conversation complète', 'Full conversation')), convPane());
    if (compose) main.append(compose);   // après #body, enfant direct de main : il colle en bas tant que main défile
    applyConvView(it);
  }
  const stick = $('dstick'); stick.className = it.state + ($('main').scrollTop > 0 ? ' stuck' : '');
  const sinfo = $('dsinfo'); sinfo.replaceChildren();
  const head = $('head'); head.replaceChildren(); head.className = it.state;
  { const dt = el('div', 'dtitle', label(it)), d = driftTag(it); dt.title = label(it); if (d) dt.append(d); sinfo.append(dt); }
  const sline = el('div', 'sline'); sinfo.append(sline);
  const chip = el('span', 'chip'); chip.append(el('span', 'dot'));
  if (it.state === 'busy') chip.append(spinLabel(it)); else chip.append(T(LABEL[it.state] + ' · depuis ' + ago(data.now - it.since), LABEL[it.state] + ' · for ' + ago(data.now - it.since)) + (it.waitingFor ? ' · ' + it.waitingFor : '') + (it.owed ? T(' · réponse attendue', ' · reply awaited') : ''));
  if (it.status === 'shell' && it.state !== 'shell') { const t = el('span', 'tag cl', T('commande en arrière-plan', 'background command')); t.title = T('Tour terminé ; une commande lancée en arrière-plan tourne encore dans cette session', 'Turn finished; a command started in the background is still running in this session'); chip.append(t); }
  if (isLive(it) && schedOf(it).length) { const t = el('span', 'tag sched', '⏰ ' + schedOf(it).map(j => j.at ? new Date(j.at).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' }) : '?').join(', ')); t.title = schedList(it); chip.append(t); }
  if (isLive(it) && mcpDownTag(it.mcpDown)) { const t = el('span', 'tag mcpdown', mcpDownTag(it.mcpDown)); t.title = it.mcpDown.join('\n') + '\n\n' + MCP_DOWN_HINT(); chip.append(t); }
  { const t = browserTagEl(it, 'tag'); if (t) chip.append(t); }
  { const t = accountTagEl(it, 'tag'); if (t) chip.append(t); }
  if (it.stale) { const t = el('span', 'tag cl', T('statut corrigé d\'après l\'écran', 'status corrected from the screen')); t.title = T('Claude Code la déclare encore « au travail », mais ' + (it.stale === 'hook' ? 'elle a signalé la fin de son tour (hook Stop)' : 'son écran montre un tour terminé'), 'Claude Code still reports it as "working", but ' + (it.stale === 'hook' ? 'it signalled the end of its turn (Stop hook)' : 'its screen shows a finished turn')); chip.append(t); }
  sline.append(chip);
  // Dossier de la session, toujours visible : son nom seul (la ligne est étroite) ; le chemin complet est dans
  // l'infobulle et dans « détails ».
  if (it.cwd) { const f = el('span', 'hcwd', '📁 ' + (it.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || it.cwd)); f.title = T('Dossier de la session : ', 'Folder of the session: ') + it.cwd; sline.append(f); }
  if (it.model) sline.append(modelBadge(it.model, false, T('Modèle du dernier message de la session (suit un /model en cours de route)', 'Model of the last message of the session (follows a /model on the way)')));
  if (it.tokens) { sline.append(el('span', 'tok', T('  ·  contexte ', '  ·  context ')), ctxGauge(it.tokens)); const hi = handoffInline(it); if (hi) sline.append(hi); }
  const meta = el('div', 'meta', [it.machine ? '🖧 ' + it.machine : null, it.name, short(it.cwd), it.pid ? 'pid ' + it.pid : null, it.sessionId, it.version ? 'v' + it.version : null, it.startedAt ? T('lancée il y a ' + ago(data.now - it.startedAt), 'started ' + ago(data.now - it.startedAt) + ' ago') : null].filter(Boolean).join(' · '));
  meta.classList.add('dmeta');
  // Une ligne : tags, PR, et « détails » qui déplie le chemin, le pid, l'identifiant, la version et le dernier commit
  // (repli retenu pour toutes les sessions : cc.headmore).
  const hrow = el('div', 'hrow'), dtags = tagChips(it, 'dtags'); if (dtags) hrow.append(dtags);
  const a = prLink(it); if (a) { const pr = el('span', 'hpr'); pr.append(a); prTags(it).forEach(t => pr.append(t)); const dt = deployTag(it); if (dt) pr.append(dt); hrow.append(pr); }
  { const rq = requestLink(it); if (rq) hrow.append(rq); }
  const more = localStorage.getItem('cc.headmore') === '1'; head.classList.toggle('more', more);
  // Écran étroit : « détails » replie aussi la fiche (indicateurs, MCP, git, résumé, fichiers — voir app.css), d'où son nom.
  const dt = el('a', 'hmore', more ? T('▾ moins', '▾ less') : NARROW.matches ? T('▸ fiche et détails', '▸ sheet and details') : T('▸ détails', '▸ details')); dt.href = '#';
  dt.title = more ? T('Replier le chemin, le pid, l’identifiant et le dernier commit', 'Fold the path, pid, id and last commit') : T('Chemin, pid, identifiant de session, version, dernier commit', 'Path, pid, session id, version, last commit');
  dt.onclick = e => { e.preventDefault(); localStorage.setItem('cc.headmore', more ? '0' : '1'); renderDetail(); };
  hrow.append(dt); head.append(hrow, meta);
  // Ce que la session attend ou qui l'attend (messages en file, réveils programmés, réponses de collègues,
  // validations) et sa fiche : dans la colonne « Contexte » quand elle est à côté de l'historique, sinon dans
  // l'en-tête (colonne repliée, zone étroite, session sans terminal).
  const cs = $('ctxsess'), cw = $('ctxwait'), side = !!cs && !!cw && ctxSide(), wait = side ? cw : head, fiche = side ? cs : head;
  if (cs) cs.replaceChildren(); if (cw) cw.replaceChildren();
  // Hors colonne, les messages en file restent en tête des derniers prompts — sauf colonne repliée : ils seraient masqués avec elle.
  const folded = !!cs && !!cs.closest('.split.noprompts');
  const dq = side || folded ? it.queued || [] : [];
  if (dq.length) wait.append(queuedBlock(dq));
  const dsch = isLive(it) ? schedOf(it) : [];
  if (dsch.length) {
    const box = el('div', 'twaits sched');
    for (const j of dsch) {
      const l = el('div', 'tw sched', schedLine(j, data.now) + (j.durable ? T(' · enregistrée sur disque', ' · saved on disk') : ''));
      if (j.prompt) { l.append(el('span', 'tx', ' — « ' + (j.prompt.length > 220 ? j.prompt.slice(0, 220) + '…' : j.prompt) + ' »')); l.title = j.prompt; }
      box.append(l);
    }
    if (schedFragile(it).length) box.append(el('div', 'tx warn', '⚠ ' + SCHED_WARN));
    wait.append(box);
  }
  const dinb = teamsInboundOf(it);
  if (dinb) {
    const box = el('div', 'twaits');
    const l = el('div', 'tw inb', T('📥 Demande Teams de ', '📥 Teams request from ') + (dinb.chatLabel || dinb.from)); l.append(el('span', 'tx', T(' — session ouverte automatiquement ; rien n’est envoyé sans ton accord.', ' — session opened automatically; nothing is sent without your approval.')));
    if (it.kind === 'open' && it.status === 'idle') {
      const bs = el('span', 'twb'); const x = el('button', null, inboundIsArmed(it) ? T('Confirmer l’envoi à ' + (dinb.chatLabel || dinb.from), 'Confirm sending to ' + (dinb.chatLabel || dinb.from)) : T('Envoyer la réponse proposée', 'Send the proposed reply'));
      x.title = T('Demande à la session de poster sa réponse proposée dans le chat Teams (deux clics). Pour la corriger d’abord, réponds à la session.', 'Asks the session to post its proposed reply in the Teams chat (two clicks). To correct it first, reply to the session.');
      x.onclick = () => teamsInboundSend(it, dinb); bs.append(x); l.append(bs);
    }
    box.append(l); wait.append(box);
  }
  const dtws = teamsWaitsOf(it);
  if (dtws.length) {
    const box = el('div', 'twaits'), ht = hostOf(it, data).teams, far = !!it.machine;   // session d'ailleurs : les attentes se lisent, elles se pilotent sur son poste
    for (const w of dtws) {
      const l = el('div', 'tw' + (w.status === 'replied' ? ' rep' : w.alertedAt ? ' alert' : ''), teamsWaitLine(w, data.now, ht.reminders)); l.append(el('span', 'tx', T(' — « ' + w.excerpt + ' »', ' — "' + w.excerpt + '"')));
      const bs = el('span', 'twb');
      const b = (txt, action, tip) => { const x = el('button', null, txt); x.title = tip; x.onclick = () => teamsWaitAction(it, w, action); bs.append(x); };
      if (far) { box.append(l); continue; }
      if (w.status === 'open') {
        b(T('Relancer maintenant', 'Remind now'), 'remind', T('La session écrit tout de suite une relance courte dans le chat (envoi autonome), même hors calendrier', 'The session writes a short reminder in the chat right away (sent on its own), even outside the schedule'));
        b(T('Repousser', 'Snooze'), 'snooze', T('Pas de relance avant le prochain jour ouvré à 10 h', 'No reminder before the next working day at 10 am'));
      }
      b(T('Ne plus attendre', 'Stop waiting'), 'dismiss', T('Ferme l’attente : plus de relance, et une réponse éventuelle ne sera pas transmise', 'Closes the wait: no more reminders, and any reply will not be passed on'));
      l.append(bs); box.append(l);
    }
    if (!ht.enabled) box.append(el('div', 'tx', T('Surveillance éteinte : aucune réponse ne sera lue tant que « node teams-watcher.ts login » n’a pas été fait.', 'Watching is off: no reply will be read until "node teams-watcher.ts login" has been run.')));
    else if (!ht.reminders && !far) box.append(el('div', 'tx', T('Relances automatiques éteintes (modules.teams de config.json) : seul « Relancer maintenant » écrit au collègue.', 'Automatic reminders are off (modules.teams in config.json): only "Remind now" writes to your colleague.')));
    wait.append(box);
  }
  const dvals = validationsOf(it);
  if (dvals && dvals.items.length) {
    const box = valsBlock('s:' + it.sessionId, dvals.items, T('Validations métier — ' + (validationBadge(dvals) || 'aucune en cours') + ' · une validation n’est pas un go', 'Business validations — ' + (validationBadge(dvals) || 'none pending') + ' · a validation is not a go'),
      () => { const v = validationsOf(it); return v ? v.items : []; });
    wait.append(box);
  }
  { const n = $('ctxwn'); if (n) { const k = side ? waitCount({ queued: dq, sched: dsch, inbound: dinb, waits: dtws, vals: dvals }) : 0; n.textContent = k ? ' · ' + k : ''; } }
  { const hb = it.headless ? null : handoffBlock(it); if (hb) head.append(hb); }
  { const tb = it.headless || !data.team ? null : teamBlock(it); if (tb) head.append(tb); }
  // Fiche de la session (temps de travail, sous-agents, git) : même règle que les attentes, plus haut.
  if (it.sessionId) {
    const ib = el('details', 'twaits indic'); ib.id = 'indic'; ib.hidden = true; fiche.append(ib);
    // Serveurs MCP de la session, rangés comme dans /mcp (mcpDraw).
    const mb = el('details', 'twaits indic mcp'); mb.id = 'mcpbox'; mb.hidden = true; fiche.append(mb);
    indicDraw(it); mcpDraw(it); indicLoad(it);
  }
  // « Pourquoi ce statut ? » : d'où vient l'état affiché (whyDraw), pour une session ouverte.
  if (isLive(it) && it.pid) { const wb = el('details', 'twaits indic why'); wb.id = 'whybox'; fiche.append(wb); whyDraw(it); }
  if (it.kind === 'peer') fiche.append(hostBlock(it));
  if (isLive(it)) fiche.append(gitBlock(it));
  { const eb = it.kind === 'open' && data.environments ? envBlock(it) : null; if (eb) fiche.append(eb); }
  { const gb = gestData ? gestBlock(it) : null; if (gb) fiche.append(gb); }
  // Résumé de la session : sa section de la colonne, sinon un bloc dépliable de l'en-tête.
  if (it.sessionId) {
    const cr = $('ctxrecap'); let rb = cr && cr.firstElementChild;
    if (side && cr) { if (!rb) { rb = el('div', 'twaits recap'); rb.id = 'recap'; rb.hidden = true; cr.append(rb); } }
    else { if (cr) cr.replaceChildren(); rb = el('details', 'twaits indic recap'); rb.id = 'recap'; rb.hidden = true; head.append(rb); }
    recapDraw(it);
  }
  // Fichiers et livrables : leur section de la colonne, sinon un bloc dépliable de l'en-tête.
  if (it.sessionId) {
    const cf = $('ctxfiles'); let ob = cf && cf.firstElementChild;
    if (side && cf) { if (!ob) { ob = el('div', 'twaits outs'); ob.id = 'outs'; ob.hidden = true; cf.append(ob); } }
    else { if (cf) cf.replaceChildren(); ob = el('details', 'twaits indic outs'); ob.id = 'outs'; ob.hidden = true; head.append(ob); }
    outsDraw(it);
  }
  // Étapes (liste numérotée de Claude dont un numéro est cité) : leur section de la colonne, sinon un bloc dépliable de l'en-tête.
  {
    const ce = $('ctxsteps'); let sb = ce && ce.firstElementChild;
    if (side && ce) { if (!sb) { sb = el('div', 'twaits steps'); sb.id = 'steps'; sb.hidden = true; ce.append(sb); } }
    else { if (ce) ce.replaceChildren(); sb = el('details', 'twaits indic steps'); sb.id = 'steps'; sb.hidden = true; head.append(sb); }
    stepsDraw(it);
  }
  ctxSync();
  if (it.headless) {
    head.append(el('div', 'banner', T('Automate sans terminal : ce claude -p a été lancé par un script (' + (it.entrypoint || 'sdk') + '), par exemple le diagnostic automatique. Il n’a ni onglet, ni écran, et ne lit pas de réponse : il se pilote depuis son lanceur. On voit ici son avancement (derniers prompts, dernier message, git).', 'Automation without a terminal: this claude -p was started by a script (' + (it.entrypoint || 'sdk') + '), for example the automatic diagnosis. It has no tab, no screen, and reads no reply: it is driven from its launcher. Here you see its progress (recent prompts, last message, git).')));
    actionBar($('dacts'), it, actionsFor(it, actionCtx(it))); fitStick();
    return renderPromptsOnly(it);
  }
  actionBar($('dacts'), it, actionsFor({ ...it, resumeCmd: resumeCmd(it) }, actionCtx(it))); fitStick();
  if (it.kind === 'peer') {
    const b = el('div', 'banner', T('Session du poste « ' + it.machine + ' » : d’ici tu la lis et tu lui réponds ; son état git, ses attentes et le quota de son poste sont ceux lus là-bas. Afficher son onglet, la fermer, la relancer ou joindre un fichier se fait sur ', 'Session on machine "' + it.machine + '": from here you read it and reply to it; its git state, what it waits for and its machine’s quota are those read there. Showing its tab, closing it, restarting it or attaching a file is done on '));
    const u = peerPage(data.server && data.server.relay && data.server.relay.url, it);
    if (u) { const a = el('a', null, T('la page de ce poste', 'that machine’s page')); a.href = u; a.target = '_blank'; a.rel = 'noopener'; b.append(a, '.'); } else b.append(T('la page de ce poste.', 'that machine’s page.'));
    head.append(b);
  }
  if (it.kind === 'closed') head.append(el('div', 'banner', T('Session fermée : son terminal n’existe plus. Tu peux la rouvrir dans un nouvel onglet (la conversation reprend où elle s’était arrêtée)' + (it.hidden ? ', ou la ré-afficher dans la liste — elle est masquée.' : ', ou la masquer si tu n’en as plus besoin.'), 'Closed session: its terminal no longer exists. You can reopen it in a new tab (the conversation picks up where it left off)' + (it.hidden ? ', or show it in the list again — it is hidden.' : ', or hide it if you no longer need it.'))));
  const inp = $('sendtext');
  if (inp) {
    // Au travail : l'invite de Claude Code reste vide et active — le message y est tapé et Claude Code le met EN FILE,
    // comme s'il avait été tapé dans le terminal pendant le tour.
    const queue = it.status === 'busy', can = it.status === 'idle' || it.status === 'shell' || queue;
    inp.disabled = $('sendbtn').disabled = !can || sending;
    $('compose').classList.toggle('dlgwait', it.status === 'waiting');   // téléphone : zone masquée, la réponse se donne dans le dialogue au-dessus
    const tiny = NARROW.matches;   // pas de clavier : ni raccourcis ni touches dans le texte d'invite, qui tient sur une ligne
    // Proposition : sur une ligne, comme dans le terminal (coupée par « … » en CSS) ; l'étape visée passe au survol.
    const sg = suggestKey === it.key && !queue && can ? suggestion : null;
    syncSendBtn(it); inp.classList.toggle('sugph', !!sg);
    inp.placeholder = sg ? (suggestGuessed ? '💭 ' : '💡 ') + sg + (tiny ? '' : T('   ( Entrée : ' + (suggestGuessed ? 'envoyer' : 'lancer') + ' · Tab : modifier )', '   ( Enter: ' + (suggestGuessed ? 'send' : 'launch') + ' · Tab: edit )'))
      : tiny ? (queue ? T('Message…', 'Message…') : can ? T('Répondre…', 'Reply…') : T('Pas d’invite libre', 'No free prompt'))
      : queue ? T('La session travaille : ton message sera mis en file  ( r )  — Entrée pour l’ajouter · Maj+Entrée : à la ligne', 'The session is working: your message will be queued  ( r )  — Enter to add it · Shift+Enter: new line')
      : can ? T('Répondre à cette session…  ( r )  — Entrée pour envoyer · Maj+Entrée : à la ligne', 'Reply to this session…  ( r )  — Enter to send · Shift+Enter: new line')
      : T('Réponse impossible : la session ' + (it.status === 'waiting' ? 'attend la réponse à un dialogue — réponds-y dans le panneau au-dessus (dialogue ou menu) ou dans son onglet' : 'n’a pas d’invite libre'), 'Cannot reply: the session ' + (it.status === 'waiting' ? 'is waiting for the answer to a dialog — answer it in the panel above (dialog or menu) or in its tab' : 'has no free prompt'));
    $('sendhint').textContent = queue ? T('Tapé dans l’invite de la session pendant qu’elle travaille : Claude Code le met en file et le prend dès qu’il peut (comme dans le terminal). Seulement si son invite est vide — les retours à la ligne y deviennent des espaces.', 'Typed into the session prompt while it works: Claude Code queues it and takes it as soon as it can (as in the terminal). Only if its prompt is empty — line breaks become spaces.')
      : can ? T('Tapé dans le terminal de la session, seulement si son invite est vide — les retours à la ligne y deviennent des espaces.', 'Typed into the session terminal, only if its prompt is empty — line breaks become spaces.') : '';
    inp.title = (sg ? (suggestGuessed ? T('Réponse probable : ', 'Likely reply: ') + sg + '\n' + GUESS_TIP() : T('Proposition de Claude Code : ', 'Claude Code suggestion: ') + sg
      + (sg.endsWith('…') ? T('\nCoupée à l’écran (…) : Entrée envoie son texte complet, que la page ne peut pas lire ; Tab pour la réécrire.', '\nCut off on screen (…): Enter sends its full text, which the page cannot read; Tab to rewrite it.') : ''))
      + (suggestHint ? '\n→ ' + suggestHint : '') + '\n\n' : '') + $('sendhint').textContent;   // l'aide n'occupe plus une ligne sous la zone : elle passe au survol
  }
  renderPromptsOnly(it);
}
// Colonne « Contexte » : une section repliable (titre cliquable) ; repli retenu pour toutes les sessions (cc.ctx.<nom>).
// À droite du titre, #ctxa-<nom> reçoit les boutons de la section : ils restent visibles quand son contenu est long.
function ctxSection(name, title, content) {
  const s = el('div', 'ctxsec'), hr = el('div', 'ctxhr'), h = el('button', 'ctxh'), a = el('span', 'ctxa'); s.id = 'ctxs-' + name; h.type = 'button'; h.append(title); a.id = 'ctxa-' + name;
  s.classList.toggle('shut', localStorage.getItem('cc.ctx.' + name) === '0');
  h.onclick = () => localStorage.setItem('cc.ctx.' + name, s.classList.toggle('shut') ? '0' : '1');
  hr.append(h, a); s.append(hr, content); return s;
}
// Vrai quand la colonne est affichée À CÔTÉ de l'historique (ni repliée, ni empilée dessous faute de largeur).
const ctxSide = () => { const s = document.querySelector('#body > .split'); return !!s && !s.classList.contains('noprompts') && getComputedStyle(s).flexDirection === 'row'; };
// Une section disparaît quand elle n'a rien à montrer (contenu dans l'en-tête, rien d'attendu, indicateurs pas encore lus).
function ctxSync() {
  for (const [sec, box] of [['ctxs-wait', 'ctxwait'], ['ctxs-recap', 'ctxrecap'], ['ctxs-session', 'ctxsess'], ['ctxs-files', 'ctxfiles'], ['ctxs-steps', 'ctxsteps']]) { const s = $(sec), c = $(box); if (s && c) s.hidden = ![...c.children].some(x => !x.hidden); }
}
// Rang, dans la conversation chargée, du message de Claude qui porte la liste des étapes ; -1 s'il n'y est pas (pas
// encore chargé, ou conversation non affichée). Plusieurs blocs d'un même message ont la même date : le plus long.
function stepsMsg(it) {
  const c = conv, cw = $('conv'), at = it.steps && it.steps.at; if (!at || !cw || cw.hidden || !c || c.key !== it.key || !Array.isArray(c.items)) return -1;
  let k = -1;
  c.items.forEach((m, i) => { if (m && m.r === 'assistant' && m.at && Date.parse(m.at) === at && (k < 0 || String(m.t || '').length > String(c.items[k].t || '').length)) k = i; });
  return k;
}
// Bloc « Étapes » : la liste numérotée de Claude, ✓ sur ce qu'un prompt a déjà lancé, ▶ sur ce que vise la proposition
// en cours. Redessiné seulement quand il change.
function stepsDraw(it) {
  const box = $('steps'); if (!box) return;
  const rows = planRows(it.steps), col = box.tagName !== 'DETAILS', ci = col && rows.length ? stepsMsg(it) : -1;
  const sig = JSON.stringify([it.key, rows, ci]);
  if (box.dataset.sig === sig) return;
  const slot = col ? $('ctxa-steps') : null, cnt = col ? $('ctxen') : null, nd = rows.filter(r => r.at).length, count = rows.length ? ' · ' + nd + '/' + rows.length : '';
  if (slot) slot.replaceChildren(); if (cnt) cnt.textContent = count;
  box.dataset.sig = sig; box.hidden = !rows.length; box.replaceChildren(); if (box.hidden) return;
  if (!col) {
    const sm = el('summary', 'vh', '🪜 ' + T('Étapes', 'Steps') + count);
    sm.title = T('La liste numérotée de Claude dont un prompt ou la proposition cite un numéro', 'Claude’s numbered list of which a prompt or the suggestion cites a number');
    box.open = localStorage.getItem('cc.steps') !== '0';
    box.ontoggle = () => localStorage.setItem('cc.steps', box.open ? '1' : '0');
    box.append(sm);
  }
  for (const r of rows) {
    const l = el('div', 'tw st ' + r.state);
    l.append(el('span', 'sn', r.state === 'cur' ? '▶' : r.at ? '✓' : '·'), el('span', 'sx', r.n + '. ' + r.text));
    l.title = [r.n + '. ' + r.text, r.state === 'cur' ? T('Visée par la proposition en cours', 'What the current suggestion points to') : '',
      r.at ? T('Lancée par ton prompt du ', 'Launched by your prompt of ') + new Date(r.at).toLocaleString(LOCALE) : r.state === 'cur' ? '' : T('Pas encore lancée', 'Not launched yet')].filter(Boolean).join(' · ');
    box.append(l);
  }
  if (slot && ci >= 0) {
    const b = el('button', null, T('↥ message', '↥ message')); b.type = 'button';
    b.title = T('Fait défiler la conversation jusqu’au message où Claude a écrit cette liste', 'Scrolls the conversation to the message where Claude wrote this list');
    b.onclick = () => outlineGo(ci); slot.append(b);
  }
}
// Combien de choses sont attendues, pour le titre de la section « En attente » : messages en file, réveils programmés,
// demande Teams entrante, réponses de collègues pas encore arrivées, validations attendues. Une réponse arrivée ou une
// validation tranchée ne compte plus. Pure (testée : server/test/prompt-outline-page.test.ts).
function waitCount(w) {
  const n = l => (Array.isArray(l) ? l.length : 0);
  return n(w.queued) + n(w.sched) + (w.inbound ? 1 : 0) + (Array.isArray(w.waits) ? w.waits.filter(x => x && x.status === 'open').length : 0) + ((w.vals && w.vals.expected) || 0);
}
// Messages en file (tapés pendant que la session travaille) : pas encore dans l'historique, Claude Code les prendra
// au tour suivant. Le plus récent en premier.
function queuedBlock(queued) {
  const box = el('div', 'twaits queued');
  for (const q of queued.slice().reverse()) {
    const l = el('div', 'tw', T('⏵ message en file', '⏵ queued message') + (q.at ? ' · ' + convWhen(q.at) : ''));
    l.title = T('Mis en file pendant que la session travaille : Claude Code le prendra dès qu’il peut', 'Queued while the session works: Claude Code will take it as soon as it can');
    l.append(el('div', 'tx', q.text)); box.append(l);
  }
  return box;
}
// Sommaire de la conversation : une entrée par message que quelqu'un a écrit à la session (toi, un collage, un
// message relayé, une autre session), dans l'ordre du fil. `origin` : la provenance d'un message (convOrigin). Pure (testée :
// server/test/prompt-outline-page.test.ts).
function promptOutline(items, origin) {
  const out = [];
  (items || []).forEach((m, i) => {
    if (!m || m.r !== 'user') return;
    const og = origin(m) || {}; if (og.cls !== '' && og.cls !== 'paste' && og.cls !== 'relay' && og.cls !== 'ses') return;
    const raw = og.cls === 'relay' ? og.who : og.cls === 'ses' ? og.who + ' : ' + (og.text || '') : og.text != null ? og.text : m.t;
    const text = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim(); if (!text) return;
    out.push({ i, at: m.at || null, kind: og.cls || 'you', text: text.length > 160 ? text.slice(0, 160) + '…' : text });
  });
  return out;
}
// Le tour en cours de lecture : rang du dernier message qui commence au-dessus du repère `y` ; -1 avant le premier.
// `tops` : positions croissantes. Pure (testée).
function outlineAt(tops, y) {
  let k = -1;
  for (let i = 0; i < tops.length; i++) { if (tops[i] <= y) k = i; else break; }
  return k;
}
// Clic sur une entrée du sommaire : le fil défile jusqu'à ce message, qui clignote une fois.
function outlineGo(i) {
  const l = $('convlist'), e = l && l.querySelector('.cm[data-ci="' + i + '"]'); if (!e) return;
  l.scrollTop = e.offsetTop - l.offsetTop - 6;
  e.classList.remove('flash'); void e.offsetWidth; e.classList.add('flash');
  outlineMark();
}
// Surligne dans le sommaire le tour affiché dans le fil (repère : le tiers haut du panneau).
function outlineMark() {
  const pr = $('prompts'), l = $('convlist'); if (!pr || !l || !pr.classList.contains('outline')) return;
  const bs = [...pr.querySelectorAll('.oline')], ids = new Set(bs.map(b => b.dataset.ci));
  const els = [...l.querySelectorAll('.cm[data-ci]')].filter(e => ids.has(e.dataset.ci));
  const k = outlineAt(els.map(e => e.offsetTop - l.offsetTop), l.scrollTop + l.clientHeight / 3), ci = k < 0 ? null : els[k].dataset.ci;
  for (const b of bs) {
    const on = b.dataset.ci === ci; if (on === b.classList.contains('cur')) continue;
    b.classList.toggle('cur', on);
    // L'entrée marquée reste dans la moitié haute de la liste : le bas du panneau peut être sous la zone de réponse.
    if (on) { const t = b.offsetTop - pr.offsetTop; if (t < pr.scrollTop || t + b.offsetHeight > pr.scrollTop + pr.clientHeight / 2) pr.scrollTop = t - pr.clientHeight / 5; }
  }
}
function renderPromptsOnly(it) {
  const pr = $('prompts'); if (!pr) return;
  // Conversation complète affichée à côté : les prompts y sont déjà en entier, la colonne en donne le sommaire.
  const cw = $('conv'), c = conv, out = pr.closest('.split') && cw && !cw.hidden && c && c.key === it.key && c.end != null && !c.err ? promptOutline(c.items, m => convOrigin(m, c.phase)) : null;
  const pt = $('ctxpt'); if (pt) pt.textContent = out ? T('Sommaire des prompts', 'Prompt outline') : T('Derniers prompts', 'Recent prompts');
  const queued = pr.closest('.split') && ctxSide() ? [] : it.queued || [];   // à côté de l'historique : la file est dans « En attente »
  stepsDraw(it);                                         // le lien vers le message de la liste dépend de la conversation chargée
  const sig = JSON.stringify([out ? [out, c.more, it.steps || null] : it.prompts || [], queued]);
  if (pr.dataset.sig !== sig) {
    pr.dataset.sig = sig; pr.replaceChildren(); pr.classList.toggle('outline', !!out);
    const ps = out ? [] : (it.prompts || []).slice().reverse();
    // Messages en file (tapés pendant qu'elle travaille) : pas encore dans l'historique, Claude Code les prendra au tour suivant.
    for (const q of queued.slice().reverse()) {
      const d = el('div', 'prompt queued'), w = el('div', 'when'); w.append(el('span', 'tag', T('en file', 'queued')), ' ' + (q.at ? new Date(q.at).toLocaleString(LOCALE) : ''));
      d.title = T('Mis en file pendant que la session travaille : Claude Code le prendra dès qu’il peut', 'Queued while the session works: Claude Code will take it as soon as it can'); d.append(w, el('div', null, q.text)); pr.append(d);
    }
    if (out) {
      if (!out.length && !queued.length) pr.append(el('div', 'empty', T('Aucun prompt dans la partie chargée de la conversation.', 'No prompt in the loaded part of the conversation.')));
      for (const o of out.slice().reverse()) {
        const b = el('button', 'oline ' + o.kind); b.type = 'button'; b.dataset.ci = o.i; b.title = o.text;
        // Un prompt qui a lancé une étape (« commence par la 1 ») : son intitulé à la suite.
        const ot = el('span', 'ot', o.text), ls = stepsLaunched(it.steps, o.at), lh = ls.map(s => (ls.length > 1 ? s.n + '. ' : '') + s.text).join(' · ');
        if (lh) { ot.append(el('span', 'ostep', ' → ' + lh)); b.title = o.text + ' → ' + lh; }
        b.append(el('span', 'when', o.at ? convWhen(o.at) : ''), ot); b.onclick = () => outlineGo(o.i); pr.append(b);
      }
      if (c.more) { const b = el('button', 'quick older', T('↑ charger plus ancien', '↑ load older')); b.onclick = () => loadConv(it, 'older'); pr.append(b); }
      outlineMark(); return;
    }
    if (!ps.length && !queued.length) pr.append(el('div', 'empty', it.headless ? T('Un automate reçoit ses consignes par son lanceur : rien dans l’historique des prompts.', 'An automation gets its instructions from its launcher: nothing in the prompt history.') : T('Aucun prompt récent dans l\'historique.', 'No recent prompt in the history.')));
    for (const p of ps) { const d = el('div', 'prompt'); d.append(el('div', 'when', new Date(p.at).toLocaleString(LOCALE)), el('div', null, p.text)); pr.append(d); }
  }
}

function renderOverview() {
  const head = $('head'), body = $('body'); const items = allItems().filter(it => !it.hidden);
  head.className = ''; head.replaceChildren(el('div', 'dtitle', T('Vue d\'ensemble', 'Overview')), langSwitch());
  const tiles = el('div', 'tiles');
  for (const st of ['waiting', 'ask', 'done', 'busy', 'shell', 'idle', 'auto', 'closed']) {
    const n = items.filter(it => it.state === st).length, on = activeState() === st;
    const t = el('button', 'tile ' + st + (on ? ' on' : '') + (n ? '' : ' zero')); t.type = 'button';
    t.append(el('b', null, n), el('span', null, LABEL[st]));
    t.title = on ? T('Filtre actif — clic : afficher toutes les sessions', 'Filter on — click: show all sessions') : T('Clic : ne montrer que ces sessions dans la liste', 'Click: show only these sessions in the list');
    t.onclick = () => filterState(st); tiles.append(t);
  }
  head.append(tiles);
  const cl = allItems().filter(closable);
  const nsig = idleSig() + '/' + suggestSig() + '/' + restartSig() + '/' + data.restarts.length + ':' + (data.restarts.length ? data.restarts[data.restarts.length - 1].at : 0) + '/' + data.notifs.length + '/' + (data.notifs.length ? data.notifs[data.notifs.length - 1].at : 0) + '/' + (data.reboot ? data.reboot.sessions.map(s => s.sessionId).join(',') : '') + '/' + cl.map(it => it.key).join(',') + '/' + closeSig()
    + '/' + (data.quota || []).map(q => q.alias + ':' + q.weeklyPct + ':' + q.measuredAt + ':' + q.status + ':' + (q.active ? 1 : 0)).join(',') + '/' + (data.account ? data.account.uuid : '') + (canWrite ? 'w' : 'r') + '/' + Math.floor(Date.now() / 60000) + '/' + (autoData ? autoData.now : '');
  if (body.dataset.sig === 'overview' && body.dataset.n === nsig) return;
  body.dataset.sig = 'overview'; body.dataset.n = nsig; body.replaceChildren();
  const rp = rebootPanel(); if (rp) body.append(rp);
  const qs = quotaSection(); if (qs) body.append(el('h2', null, T('Quota Claude de la semaine', 'Claude quota this week')), qs);
  const ap = accountPanel(); if (ap) { if (!qs) body.append(el('h2', null, T('Compte Claude', 'Claude account'))); body.append(ap); }
  const sg = suggestPanel(); if (sg) body.append(sg);
  const sp = restartPanel(); if (sp) body.append(sp);
  const as = automationSection(); if (as) body.append(el('h2', null, T('Automates du poste', 'Automations on this machine')), as);
  if (cl.length) {
    body.append(el('h2', null, T('Peuvent se fermer — ', 'Can be closed — ') + cl.length));
    const act = el('div', 'actions');
    const bc = el('button', 'primary', closeBtnLabel(data.closing, T('Fermer la sélection…', 'Close the selection…'))); bc.disabled = closeRunning(); bc.title = T('Ferme les sessions cochées (/exit) ; elles restent reprenables depuis « Fermées »', 'Closes the checked sessions (/exit); they can still be reopened from "Closed"'); bc.onclick = () => closeMany(cl.filter(it => closePick.get(it.key) !== false));
    const bt = el('button', null, T('Tout cocher / décocher', 'Check / uncheck all')); bt.onclick = () => { const all = cl.every(it => closePick.get(it.key) !== false); cl.forEach(it => closePick.set(it.key, !all)); renderDetail(true); };
    act.append(bc, bt); body.append(act);
    const box = el('div', 'notifs');
    for (const it of cl) { const d = el('div', 'notif done pick');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = closePick.get(it.key) !== false; cb.onclick = e => e.stopPropagation(); cb.onchange = () => closePick.set(it.key, cb.checked);
      d.append(cb, el('span', 'when', it.git.worktree ? it.git.top.split('\\').pop() : T('sans worktree', 'no worktree')), el('span', 'nt', label(it)), el('span', 'nx', T((prMerged(it) ? 'PR #' + it.pr + ' mergée' : 'branche intégrée à master') + (it.git.worktree ? ', rien à commiter ni à pousser' : ''), (prMerged(it) ? 'PR #' + it.pr + ' merged' : 'branch merged into master') + (it.git.worktree ? ', nothing to commit or push' : '')))); d.title = T('Sélectionner la session', 'Select the session'); d.onclick = () => select(it.key, true); box.append(d); }
    body.append(box);
  }
  const ip = idlePanel(); if (ip) body.append(ip);
  body.append(el('h2', null, T('Notifications récentes', 'Recent notifications')));
  if (!data.notifs.length) body.append(el('div', 'empty', T('Aucune notification envoyée pour l\'instant.', 'No notification sent yet.')));
  else {
    const box = el('div', 'notifs');
    for (const nf of data.notifs.slice().reverse().slice(0, 30)) {
      const d = el('div', 'notif ' + (nf.kind === 'waiting' || nf.kind === 'automation' || nf.kind === 'event' || nf.kind === 'connection' ? 'waiting' : nf.kind === 'launcher' ? 'ask' : 'done'));
      d.append(el('span', 'dot'), el('span', 'when', new Date(nf.at).toLocaleString(LOCALE)), el('span', 'nt', (nf.kind === 'launcher' ? '🤖 ' : '') + nf.title), el('span', 'nx', nf.text));
      const does = notifClick(nf, nf.sessionId ? byKey(nf.sessionId) : null, canWrite);
      d.title = { pass: T('Ouvrir cette passe', 'Open this pass'), run: T('Ouvrir le dernier run de HD-', 'Open the last run of HD-') + nf.hd, launcher: T('Ouvrir la vue Lanceur', 'Open the Launcher view'), none: '',
        select: T('Sélectionner la session', 'Select the session'), reopen: T('Session fermée : la rouvrir dans un nouvel onglet et l’afficher', 'Closed session: reopen it in a new tab and show it'), gone: T('Cette session n’est plus listée', 'This session is no longer listed') }[does];
      d.onclick = () => {
        const it = nf.sessionId ? byKey(nf.sessionId) : null, act = notifClick(nf, it, canWrite);   // relu au clic : la session a pu se fermer depuis le dessin
        if (act === 'pass') openPass(nf.pass); else if (act === 'run') openRun(nf.hd); else if (act === 'launcher') openLauncher();
        else if (act === 'select') select(nf.sessionId, true);
        else if (act === 'reopen') { if (it) select(nf.sessionId, true); void reopen(it || { sessionId: nf.sessionId, title: nf.title }); }
        else if (act === 'gone') say(T('cette session n\'est plus listée', 'this session is no longer listed'));
      };
      box.append(d);
    }
    body.append(box);
  }
  body.append(el('h2', null, T('Raccourcis clavier', 'Keyboard shortcuts')));
  const keys = el('div', 'keys');
  for (const [k, d] of [['/', T('rechercher (titre, prompt, numéro de PR, dossier, identifiant) — le début d’un filtre (« ta », « do », « et »…) propose les filtres tag:, domaine:, etat:…, puis leurs valeurs ; Tab complète', 'search (title, prompt, PR number, folder, id) — the start of a filter ("ta", "do", "st"…) suggests the filters tag:, domaine:, state:…, then their values; Tab completes')], ['↑ ↓', T('parcourir les sessions — menu ouvert dans le terminal (pavé de touches affiché) : les flèches, Entrée, Espace et ⌫ vont au menu', 'move through the sessions — menu open in the terminal (key pad shown): the arrows, Enter, Space and ⌫ go to the menu')], [T('Entrée', 'Enter'), T('afficher l\'onglet de la session (ou rouvrir une session fermée)', 'show the session tab (or reopen a closed session)')],
                        ['n', T('aller à la prochaine session à traiter et afficher son onglet', 'go to the next session to handle and show its tab')], ['r', T('répondre à la session sélectionnée (Entrée envoie)', 'reply to the selected session (Enter sends)')], ['/', T('zone de réponse : menu des commandes de la session — ↑ ↓ choisir, Tab ou Entrée compléter, Échap fermer', 'reply box: the session’s command menu — ↑ ↓ choose, Tab or Enter complete, Esc close')], ['p', T('reprendre la proposition de prompt de Claude Code dans la zone de réponse (Entrée l’envoie) — aussi Tab dans la zone vide', 'take the Claude Code prompt suggestion into the reply box (Enter sends it) — also Tab in the empty box')],['f', T('mettre la session en favori, ou la retirer (★ à côté de la recherche : favoris seulement)', 'add the session to favourites, or remove it (★ next to the search: favourites only)')], ['c', T('copier la commande de reprise', 'copy the resume command')], ['1 – 9', T('session bloquée sur un dialogue : choisir l’option correspondante (tapée dans son terminal)', 'session waiting on a dialog: pick the matching option (typed into its terminal)')], ['+', T('lancer une nouvelle session (dossier, premier message, modèle)', 'start a new session (folder, first message, model)')], ['d', T('nouvelle session à partir de la session sélectionnée : elle reprend toute sa conversation (fork), l’originale n’est pas touchée', 'new session from the selected session: it carries over its whole conversation (fork), the original is not touched')],['h', T('basculer entre l’écran du terminal et la conversation complète (tout l’historique, relu dans le transcript)', 'switch between the terminal screen and the full conversation (the whole history, read from the transcript)')], ['b', T('revenir à la session consultée juste avant (liste « Consultées récemment » en tête)', 'go back to the session viewed just before ("Recently viewed" list at the top)')], ['x', T('fermer la session sélectionnée (avec confirmation ; elle reste reprenable) — sur une session déjà fermée : la masquer / ré-afficher', 'close the selected session (with confirmation; it can still be reopened) — on a session already closed: hide / show it again')], [T('Échap', 'Esc'), T('vider la recherche, puis revenir à cette vue', 'clear the search, then come back to this view')],
                        [T('sélection', 'selection'), T('tout texte sélectionné à la souris est copié dans le presse-papier au relâchement', 'any text selected with the mouse is copied to the clipboard on release')], ['Ctrl+K Ctrl+U', T('zone de saisie : couper jusqu’à la fin / au début de la ligne', 'text box: cut to the end / start of the line')], ['Ctrl+Y', T('zone de saisie : recoller le dernier texte coupé', 'text box: paste back the last cut text')], ['Ctrl+E', T('zone de saisie : aller en fin de ligne', 'text box: go to the end of the line')], ['Alt+B Alt+F', T('zone de saisie : reculer / avancer d’un mot', 'text box: move back / forward one word')], ['Ctrl+_', T('zone de saisie : annuler (comme Ctrl+Z)', 'text box: undo (like Ctrl+Z)')]]) {
    const kk = el('span'); k.split(' ').forEach((x, i) => { if (i) kk.append(' '); kk.append(el('kbd', null, x)); }); keys.append(kk, el('span', null, d));
  }
  body.append(keys);
  body.append(el('h2', null, T('Dernières relances', 'Recent restarts')));
  if (!data.restarts.length) body.append(el('div', 'empty', T('Aucune relance enregistrée.', 'No restart recorded.')));
  else {
    const w = el('div', 'tablewrap'), t = el('table'), hr = el('tr'); [T('Quand', 'When'), 'Session', T('Résultat', 'Result')].forEach(h => hr.append(el('th', null, h))); t.append(hr);
    for (const r of data.restarts.slice().reverse()) { const tr = el('tr');
      tr.append(el('td', null, new Date(r.at).toLocaleString(LOCALE)), el('td', null, r.name + ' (' + r.sessionId.slice(0, 8) + ')'), el('td', r.code === 0 ? 'ok' : 'ko', r.result)); t.append(tr); }
    w.append(t); body.append(w);
  }
}

// ── Dialogues ──
// Une session qui ATTEND affiche un dialogue dans son terminal : question à choix (AskUserQuestion), demande de
// permission, menu. On le lit sur l'écran (options « N. libellé » au-dessus du pied « Enter to select · Esc to
// cancel ») et on propose de cliquer l'option : la page tape son chiffre dans la console. Le clavier ci-dessous
// couvre le reste (cases à cocher, onglets de questions, « Submit »), l'écran du terminal montre le résultat.
// QUESTION AVEC APERÇU : chaque option porte une maquette, dessinée dans un cadre À DROITE de la liste. Deux effets.
// Le cadre partage les lignes des options (« 1. libellé     ┌────┐ ») : on coupe la ligne au cadre, sinon il finit
// dans le libellé. Et ce dialogue-là N'ÉCOUTE PAS LES CHIFFRES (son pied : « Enter to select · ↑/↓ to navigate · n to
// add notes ») : `preview` le signale, l'option se choisit alors aux flèches depuis le curseur, puis Entrée.
const SEP = /^[─━═-]{8,}$/, BOX = /\s+[┌╭│└╰├].*$/;
function parseDialog(text) {
  const R = text.split('\n'), L = R.map(s => s.replace(/^\s*│ ?/, '').replace(/\s*│\s*$/, ''));
  let end = L.length;
  for (let i = L.length - 1; i >= Math.max(0, L.length - 14); i--) if (/enter to (select|confirm|submit|view)|esc to (cancel|exit|go back|close)|to navigate/i.test(L[i])) { end = i; break; }
  const opts = []; let first = -1, last = -1, submit = false, preview = false;
  for (let i = Math.max(0, end - 45); i < end; i++) {
    if (opts.length && (/^\s{4,}[┌╭│└╰├]/.test(R[i]) || /^\s*Notes: press n\b/.test(R[i]))) { preview = true; continue; }   // cadre seul, pied de l'aperçu
    if (/\S\s+[┌╭│└╰├]/.test(R[i]) && !/^\s*│/.test(R[i])) { L[i] = R[i].replace(BOX, ''); preview = true; }
    const m = L[i].match(/^\s*(❯\s*)?(\d{1,2})\.\s+(.*\S)\s*$/);
    if (m) {
      const num = +m[2];
      if (num === 1) { opts.length = 0; first = i; }
      if (num === opts.length + 1) { opts.push({ num, label: m[3], sel: !!m[1], expect: m[2] + '. ' + m[3], desc: [] }); last = i; continue; }
    }
    const t = L[i].trim();
    if (opts.length && t === 'Submit') { submit = true; continue; }   // ligne « Submit » d'un choix multiple
    if (opts.length && t && !SEP.test(t) && /^\s{3,}/.test(L[i])) opts[opts.length - 1].desc.push(t);
  }
  if (!opts.length) return null;
  // LISTE NUMÉROTÉE DE LA CONVERSATION, PUIS UN MENU : « /mcp » ouvert sous une réponse qui finit par « 1. … 2. … 3. … »
  // donnait ces lignes pour les options du menu, et le menu lui-même n'était plus pilotable. Le trait qui ouvre le menu
  // les sépare : après le dernier trait qui suit les options, un dialogue n'a plus qu'une ligne (« Chat about this »),
  // un menu en a davantage (titre, lignes). null : parseKeyMenu prend alors l'écran.
  for (let i = end - 1, n = 0; i > last; i--) {
    const t = L[i].trim();
    if (/^[▔─━═-]{8,}$/.test(t)) { if (n > 2) return null; break; }
    if (t) n++;
  }
  // LA QUESTION : tout ce qui précède les options, jusqu'au trait qui ouvre le dialogue (ou à ses onglets) — une
  // question longue (un plan à approuver) se lit en entier, avec ses paragraphes. Sans trait au-dessus (demande de
  // permission), rien ne borne le dialogue : on s'en tient alors aux 8 dernières lignes, sur 14 au plus.
  let q = [], tabs = null, bound = false;
  for (let i = first - 1; i >= 0 && first - i <= 120; i--) {
    const t = L[i].trim();
    if (SEP.test(t)) { bound = true; break; }
    if (/[☐☒✔]/.test(t) && /submit|→|←/i.test(t)) { tabs = t; bound = true; break; }
    q.unshift({ i, t });
  }
  if (!bound) q = q.filter(x => x.t && first - x.i <= 14).slice(-8);
  q = q.filter((x, k) => x.t || (k && q[k - 1].t)).map(x => x.t);
  while (q.length && !q[q.length - 1]) q.pop();
  return { opts, q: q.join('\n'), tabs, submit, preview, multi: opts.some(o => /^\[[ ✔xX]\]/.test(o.label)), foot: end < L.length ? L[end].trim() : '' };
}
// MENU SANS OPTIONS NUMÉROTÉES (/mcp, /permissions, /config…) : rien à cliquer par son chiffre, mais le pied du dialogue
// (« ↑/↓ to navigate · Enter to view · Esc to close ») dit qu'il attend des touches. On rend ce que le terminal affiche
// depuis le trait qui ouvre le menu jusqu'au pied : le pavé de touches se lit alors sans l'écran complet (téléphone,
// vue « conversation »). Le pied sert de repère : le serveur le retrouve à l'écran avant chaque touche.
function parseKeyMenu(text) {
  const L = text.split('\n');
  let foot = -1;
  for (let i = L.length - 1; i >= Math.max(0, L.length - 14); i--) if (/enter to (select|confirm|submit|view)|esc to (cancel|exit|go back|close)|to navigate/i.test(L[i])) { foot = i; break; }
  if (foot < 0) return null;
  let start = foot;
  for (let i = foot - 1; i >= Math.max(0, foot - 60); i--) { if (/^\s*[▔─━═]{8,}\s*$/.test(L[i])) break; start = i; }
  const body = L.slice(start, foot).map(l => l.trimEnd()); while (body.length && !body[0].trim()) body.shift(); while (body.length && !body[body.length - 1].trim()) body.pop();
  return { body: body.join('\n'), foot: L[foot].trim() };
}
// DIALOGUE SANS PIED À L'ÉCRAN : la session ATTEND, mais l'écran ne montre ni options numérotées ni pied reconnu. Un
// dialogue plus haut que la fenêtre du terminal (/status et sa liste de diagnostics) a son pied coupé ; un libellé de
// pied peut aussi changer avec Claude Code. La session ne doit pas rester sans issue depuis la page : on rend la fin de
// l'écran depuis le dernier trait, avec le même pavé de touches. `foot` vide : rien à revérifier à l'écran, et le
// serveur n'accepte alors une touche que d'une session en attente.
function parseBlindMenu(text) {
  const L = text.split('\n'); let start = Math.max(0, L.length - 60);
  for (let i = L.length - 1; i >= start; i--) if (/^\s*[▔─━═]{8,}\s*$/.test(L[i])) { start = i + 1; break; }
  const body = L.slice(start).map(l => l.trimEnd()); while (body.length && !body[0].trim()) body.shift(); while (body.length && !body[body.length - 1].trim()) body.pop();
  return { body: body.join('\n'), foot: '', blind: true };
}
const MENU_KEYS = () => [['Up', '↑', T('Monter', 'Up')], ['Down', '↓', T('Descendre', 'Down')], ['Left', '←', T('Onglet ou choix précédent', 'Previous tab or choice')], ['Right', '→', T('Onglet ou choix suivant', 'Next tab or choice')],
  ['Enter', T('Entrée', 'Enter'), T('Valider la ligne', 'Confirm the line')], ['Tab', 'Tab', T('Champ suivant', 'Next field')], ['Space', T('Espace', 'Space'), T('Cocher / décocher', 'Check / uncheck')],
  ['Backspace', '⌫', T('Effacer un caractère', 'Erase one character')], ['Esc', T('Échap', 'Esc'), T('Revenir en arrière, ou fermer le menu', 'Go back, or close the menu')]];
function renderKeyMenu(it, box, m) {
  box.append(el('h2', null, m.blind ? T('Dialogue ouvert dans le terminal — son pied n’est pas à l’écran', 'Dialog open in the terminal — its footer is not on screen') : T('Menu ouvert dans le terminal — pilote-le ici', 'Menu open in the terminal — drive it here')));
  const c = el('div', 'dlg');
  if (m.body) c.append(el('pre', 'menu', m.body));
  const kr = el('div', 'row keys pad');
  for (const [k, t, h] of MENU_KEYS()) { const b = el('button', k === 'Esc' ? 'esc' : null, t); b.title = h + (k === 'Esc' ? T('  ( touche Échap )', '  ( Esc key )') : ''); b.dataset.key = k; b.onclick = () => sendKeys(it, [{ k }], m.foot, t); kr.append(b); }
  c.append(kr);
  const row = el('div', 'row'); const inp = el('input'); inp.type = 'text'; inp.maxLength = 400; inp.autocapitalize = 'off'; inp.autocomplete = 'off'; inp.spellcheck = false;
  inp.placeholder = T('Texte à taper dans le menu (recherche, règle…) — Entrée pour le taper', 'Text to type into the menu (search, rule…) — Enter to type it');
  const go = el('button', null, T('Taper', 'Type'));
  const fire = () => { const v = inp.value; if (!v.trim()) return; inp.value = ''; inp.blur(); sendKeys(it, [{ t: v }], m.foot, T('texte tapé', 'text typed')); };
  go.onclick = fire; inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); fire(); } else if (e.key === 'Escape') inp.blur(); };
  row.append(inp, go); c.append(row);
  if (m.blind) c.append(el('div', 'hint', T('La session attend une réponse, mais la page ne reconnaît pas ce dialogue : il est sans doute plus haut que la fenêtre du terminal, qui en coupe le bas. Échap le referme le plus souvent. Les flèches du clavier, Entrée, Espace et ⌫ font comme les boutons. Chaque touche est tapée dans le terminal de la session, sans vérification de l’écran ; le texte est tapé tel quel, sans Entrée. Tant que le dialogue est ouvert, la session ne reçoit aucun message.', 'The session waits for an answer, but the page does not recognise this dialog: it is probably taller than the terminal window, which cuts off its bottom. Esc usually closes it. The keyboard arrows, Enter, Space and ⌫ act like the buttons. Each key is typed into the session terminal, without checking the screen; the text is typed as is, without Enter. While the dialog is open the session receives no message.')));
  else c.append(el('div', 'hint', T('Dans le terminal : ', 'In the terminal: ') + m.foot + '. ' + T('Les flèches du clavier, Entrée, Espace et ⌫ font comme les boutons. Chaque touche est tapée dans le terminal de la session ; ce pied de menu est revérifié à l’écran juste avant. Le texte est tapé tel quel, sans Entrée. Tant que le menu est ouvert, la session ne reçoit aucun message : Échap le referme.', 'The keyboard arrows, Enter, Space and ⌫ act like the buttons. Each key is typed into the session terminal; this menu footer is checked again on the screen just before. The text is typed as is, without Enter. While the menu is open the session receives no message: Esc closes it.')));
  box.append(c);
}
function renderStuckPrompt(it, box, draft) {
  const sig = 'stuck:' + draft;
  if (sig === lastDialogSig && box.dataset.pid === String(it.pid)) return;
  lastDialogSig = sig; box.dataset.pid = it.pid; box.replaceChildren();
  const expect = draft.split('\n').map(s => s.trim()).find(Boolean) || '';
  box.append(el('h2', null, T('Invite occupée — un texte y est resté', 'Prompt busy — some text was left in it')));
  const c = el('div', 'dlg');
  c.append(el('div', 'q', draft));
  const row = el('div', 'row');
  const go = el('button', 'primary', T('Envoyer ce texte', 'Send this text')); go.title = T('Appuie sur Entrée dans le terminal de la session : le texte resté dans l’invite part tel quel', 'Presses Enter in the session terminal: the text left in the prompt is sent as is');
  go.onclick = () => sendKeys(it, [{ k: 'Enter' }], expect, T('texte de l’invite envoyé', 'prompt text sent'));
  const clr = el('button', null, T('Vider l’invite', 'Clear the prompt')); clr.title = T('Appuie deux fois sur Échap dans le terminal de la session : le texte est effacé, rien n’est envoyé', 'Presses Esc twice in the session terminal: the text is erased, nothing is sent');
  clr.onclick = () => sendKeys(it, [{ k: 'Esc' }, { k: 'Esc' }], expect, T('invite vidée', 'prompt cleared'));
  row.append(go, clr); c.append(row);
  c.append(el('div', 'hint', T('Tant que ce texte est dans l’invite, aucun message ne peut être envoyé à la session. Envoie-le ou vide l’invite ; le texte est revérifié à l’écran juste avant.', 'While this text is in the prompt, no message can be sent to the session. Send it or clear the prompt; the text is checked again on the screen just before.')));
  box.append(c);
}
// QUESTIONS MISES DE CÔTÉ : « Chat about this » ferme le dialogue dans le terminal, et la page n'avait alors plus rien
// à montrer — les questions et leurs options disparaissaient au moment d'en discuter. Le serveur les relit dans le
// transcript (`parked` de /api/screen) : on les garde affichées, sans rien taper dans le terminal. Cliquer une option
// la recopie dans la zone de réponse. Repliées dès qu'une réponse est partie ; remplacées par le dialogue suivant.
function parkedHidden() { try { return localStorage.getItem('cc.parked.hide'); } catch { return null; } }
function parkedPick(v, q, n, o) {
  const line = (q.header || T('Question ' + n, 'Question ' + n)) + T(' : ', ': ') + o.label;
  return v && v.trim() ? v.replace(/\s+$/, '') + '\n' + line : line;
}
function renderParked(box, p) {
  box.append(el('h2', null, T('Questions mises de côté — tu as choisi d’en discuter', 'Questions set aside — you chose to chat about them')));
  const c = el('details', 'dlg qcard parked'); c.open = !p.replies;
  c.append(el('summary', null, p.questions.length > 1 ? T(p.questions.length + ' questions et leurs options', p.questions.length + ' questions and their options') : T('La question et ses options', 'The question and its options')));
  p.questions.forEach((q, i) => {
    const blk = el('div', 'qblock');
    blk.append(el('div', 'q', (q.header ? q.header + ' — ' : '') + q.question));
    const os = el('div', 'opts');
    q.options.forEach((o, j) => {
      const b = el('button', 'opt pk'); b.type = 'button'; b.append(el('span', 'n', (j + 1) + '.'), el('span', null, o.label));
      if (o.description) b.append(el('span', 'd', o.description));
      b.title = T('Recopie ce choix dans ta réponse — rien n’est envoyé', 'Copies this choice into your reply — nothing is sent');
      b.onclick = () => { const t = $('sendtext'); if (!t || t.disabled) return; t.value = parkedPick(t.value, q, i + 1, o); t.dispatchEvent(new Event('input')); t.focus(); };
      os.append(b);
    });
    blk.append(os); c.append(blk);
  });
  const row = el('div', 'row'); const hide = el('button', null, T('Masquer', 'Hide'));
  hide.onclick = () => { try { localStorage.setItem('cc.parked.hide', p.id); } catch {} lastDialogSig = null; refreshScreen(); };
  row.append(hide); c.append(row);
  c.append(el('div', 'hint', T('« Chat about this » a fermé le dialogue dans le terminal : la session attend maintenant ton message, plus un choix. Clique une option pour la recopier dans ta réponse, ou écris librement.', '"Chat about this" closed the dialog in the terminal: the session now waits for your message, not a choice. Click an option to copy it into your reply, or write freely.')));
  box.append(c);
}
// Touche Échap du clavier : un dialogue ou un menu ouvert dans le terminal la reçoit (bouton « Échap » du pavé) avant
// que la page ne s'en serve pour quitter le détail — sinon on quitte la session sans avoir pu refermer son dialogue.
function dialogEsc() {
  const b = $('dialog') && $('dialog').querySelector('button[data-key="Esc"]'); if (!b) return false;
  if (!b.disabled) b.click(); return true;
}
// Flèches, Entrée, Espace et ⌫ du clavier : même règle quand le pavé de touches est affiché (menu ouvert dans le
// terminal). Elles vont au terminal au lieu de parcourir la liste des sessions ou d'afficher l'onglet. Les flèches y vont
// toujours ; Entrée, Espace et ⌫ seulement si rien d'autre n'a le focus (ou un bouton du dialogue) : sur un autre bouton
// de la page, elles gardent leur sens. Tab reste au navigateur. null : touche qui ne va pas au pavé.
function padKeyOf(key) {
  return { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', ' ': 'Space', Backspace: 'Backspace' }[key] || null;
}
function dialogPadKey(e) {
  const k = padKeyOf(e.key), b = k && $('dialog') && $('dialog').querySelector('.pad button[data-key="' + k + '"]'); if (!b) return false;
  const a = document.activeElement, free = !a || a === document.body || $('dialog').contains(a);
  if (!/^(Up|Down|Left|Right)$/.test(k) && !free) return false;
  e.preventDefault(); if (!b.disabled) b.click(); return true;
}
let keying = false, lastDialogSig = null, keyQueue = [], settleRun = 0;
// TOUCHE DE DÉPLACEMENT : une seule touche du pavé, qui ne valide ni ne ferme rien. Cliquée pendant un envoi, elle est
// mise en attente au lieu d'être perdue. Entrée et Échap n'en sont pas : tapées d'avance, elles répondraient au dialogue
// SUIVANT (une demande de permission, par exemple) sans qu'on l'ait vu.
function navKey(keys) {
  return keys.length === 1 && ['Up', 'Down', 'Left', 'Right', 'Tab', 'Space', 'Backspace'].includes(keys[0].k);
}
// Touches en attente → le prochain envoi : celles de tête qui revérifient le même texte à l'écran, en un seul appel
// (20 touches au plus, la limite du serveur). `n` : le nombre d'entrées de la file prises.
function nextKeyBatch(queue) {
  const keys = []; let n = 0;
  while (n < queue.length && queue[n].expect === queue[0].expect && keys.length + queue[n].keys.length <= 20) keys.push(...queue[n++].keys);
  return { keys, expect: queue[0].expect, what: n > 1 ? T(n + ' touches', n + ' keys') : queue[0].what, n };
}
// Pendant un envoi : seules les touches de déplacement restent cliquables.
function lockDialog() { document.querySelectorAll('#dialog button').forEach(b => { if (!navKey([{ k: b.dataset.key }])) b.disabled = true; }); }
// APRÈS UNE TOUCHE : l'écran est relu tout de suite, puis à intervalles courts jusqu'à ce qu'il ait changé — le
// terminal répond le plus souvent en moins de 100 ms, inutile d'en attendre 350. Une dernière relecture 300 ms après le
// changement prend un affichage fait en deux temps. Un envoi plus récent arrête celui-ci.
async function settleScreen(before) {
  const run = ++settleRun, t0 = Date.now(), pause = ms => new Promise(ok => setTimeout(ok, Math.max(0, ms)));
  for (const at of [0, 80, 160, 320, 640, 1200]) {
    await pause(at - (Date.now() - t0));
    if (run !== settleRun) return;
    await refreshScreen();
    if (lastScreen !== before) break;
  }
  await pause(300);
  if (run === settleRun) refreshScreen();
}
async function sendKeys(it, keys, expect, what) {
  if (keying) { if (navKey(keys) && keyQueue.length < 20) keyQueue.push({ it, keys, expect, what }); return; }
  keying = true; lockDialog();
  const before = lastScreen; let ok = false;
  try {
    const r = await (await fetch(sx(it, '/api/keys?pid=' + it.pid), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ keys, expect }) })).json();
    ok = !r.error;
    say(r.error ? T('non envoyé : ', 'not sent: ') + r.error : T((what || 'touche envoyée') + ' — « ' + label(it) + ' »', (what || 'key sent') + ' — "' + label(it) + '"'));
  } catch { say(T('échec de la demande', 'request failed')); }
  keying = false; lastDialogSig = null; settleScreen(before);
  // Touches cliquées entre-temps : envoyées à la suite, sauf refus (le dialogue a changé) ou session quittée.
  const q = ok && selected === it.key ? keyQueue.filter(k => k.it.key === it.key) : []; keyQueue = [];
  if (q.length) { const b = nextKeyBatch(q); keyQueue = q.slice(b.n); await sendKeys(it, b.keys, b.expect, b.what); }
}
// Session INACTIVE : deux blocages se lèvent aussi d'ici. Un DIALOGUE ouvert hors attente (plus d'invite à l'écran,
// pied « Enter to select · Esc to cancel » présent) ; une INVITE OCCUPÉE — un texte y est resté (brouillon tapé dans
// le terminal, message tapé mais jamais parti, menu « / ») et tout envoi est refusé tant qu'il y est. `draft` vient de
// /api/screen : null = pas d'invite à l'écran, '' = invite libre, sinon le texte resté.
// QUESTION ENTIÈRE : l'écran abrège une question longue (« … » en fin de ligne, haut du dialogue sorti de la fenêtre du
// terminal, lignes repliées à sa largeur). Le serveur relit dans le transcript la question encore sans réponse
// (`asked` de /api/screen) : celle dont les options sont celles lues à l'écran, dans l'ordre, est affichée à sa place.
// PURE (testée : server/test/dialog-preview-page.test.ts). null : pas de question reconnue, l'écran fait foi.
function dialogFull(d, asked) {
  const norm = s => String(s || '').replace(/^\[[ ✔xX]\]\s*/, '').replace(/\s+/g, ' ').trim();
  for (const q of (asked && asked.questions) || []) {
    if (!q.question || !q.options.length || q.options.length > d.opts.length) continue;
    if (q.options.every((o, i) => norm(o.label) === norm(d.opts[i].label))) return (q.header ? q.header + ' — ' : '') + q.question;
  }
  return null;
}
function renderDialog(it, text, draft, parked, asked) {
  const box = $('dialog'); if (!box) return;
  const free = it.status === 'idle' || it.status === 'shell';
  let d = it.status === 'waiting' ? parseDialog(text) : null;
  if (!d && free && draft == null) { const x = parseDialog(text); if (x && x.foot) d = x; }
  const stuck = !d && free && draft ? draft : null;
  if (stuck) { renderStuckPrompt(it, box, stuck); return; }
  let menu = !d && (it.status === 'waiting' || (free && draft == null)) ? parseKeyMenu(text) : null;
  if (!d && !menu && it.status === 'waiting' && text.trim()) menu = parseBlindMenu(text);
  const pk = !d && !menu && parked && parked.questions && parked.questions.length && parkedHidden() !== parked.id ? parked : null;
  const full = d ? dialogFull(d, asked) : null;
  const sig = d ? JSON.stringify(d) + (full || '') : menu ? 'menu:' + JSON.stringify(menu) : pk ? 'parked:' + JSON.stringify(pk) : '';
  if (sig === lastDialogSig && box.dataset.pid === String(it.pid)) return;
  // Ne pas écraser une saisie en cours dans le panneau.
  const act = document.activeElement; if (act && (act.tagName === 'INPUT' || act.tagName === 'TEXTAREA') && box.contains(act) && act.value) return;
  lastDialogSig = sig; box.dataset.pid = it.pid; box.replaceChildren();
  if (menu) { renderKeyMenu(it, box, menu); return; }
  if (pk) { renderParked(box, pk); return; }
  if (!d) return;
  box.append(el('h2', null, T('Dialogue en attente — réponds ici', 'Pending dialog — answer here')));
  const c = el('div', 'dlg');
  if (d.tabs) c.append(el('div', 'tabs', d.tabs));
  if (full || d.q) c.append(el('div', 'q', full || d.q));
  const os = el('div', 'opts'); let other = null;
  // Touches qui AMÈNENT sur une option : son chiffre, ou — question avec aperçu, sourde aux chiffres — les flèches
  // depuis le curseur. Le chiffre valide tout seul ; après les flèches il faut Entrée.
  const at = d.opts.findIndex(o => o.sel), arrows = d.preview && at >= 0;
  const reach = o => arrows ? Array.from({ length: Math.abs(o.num - 1 - at) }, () => ({ k: o.num - 1 > at ? 'Down' : 'Up' })) : [{ t: String(o.num) }];
  for (const o of d.opts) {
    const b = el('button', 'opt' + (o.sel ? ' sel' : '')); b.append(el('span', 'n', o.num + '.'), el('span', null, o.label));
    if (o.desc.length) b.append(el('span', 'd', o.desc.join(' ')));
    { const w = browserOptionNote(o.label + ' ' + o.desc.join(' '), browserPairs()); if (w) b.append(el('span', 'd', w)); }
    b.title = arrows ? T('Amène le curseur sur l’option ' + o.num + ' puis Entrée, dans le terminal  ( touche ' + o.num + ' )', 'Moves the cursor to option ' + o.num + ' then Enter, in the terminal  ( key ' + o.num + ' )')
      : T('Tape « ' + o.num + ' » dans le terminal  ( touche ' + o.num + ' )', 'Types "' + o.num + '" into the terminal  ( key ' + o.num + ' )');
    if (!d.multi && /^(type something|other|autre)/i.test(o.label)) other = o;
    b.onclick = () => sendKeys(it, arrows ? reach(o).concat([{ k: 'Enter' }]) : reach(o), o.expect, T('option ' + o.num + ' « ' + o.label + ' »', 'option ' + o.num + ' "' + o.label + '"'));
    os.append(b);
  }
  c.append(os);
  // Choix multiple : le chiffre coche / décoche ; « Submit » se valide à part. Avec plusieurs questions, → mène à
  // l'onglet Submit (récapitulatif) ; sinon on descend du curseur jusqu'à la ligne Submit puis Entrée.
  if (d.multi && d.submit) {
    const cur = Math.max(0, d.opts.findIndex(o => o.sel)), last = d.opts.map(o => /^\[[ ✔xX]\]/.test(o.label)).lastIndexOf(true);
    const keys = d.tabs ? [{ k: 'Right' }] : Array.from({ length: last - cur + 1 }, () => ({ k: 'Down' })).concat([{ k: 'Enter' }]);
    const row = el('div', 'row'); const b = el('button', 'primary', d.tabs ? T('Valider la sélection → question suivante', 'Confirm the selection → next question') : T('Valider la sélection', 'Confirm the selection'));
    b.title = T('Le chiffre d’une option la coche ou la décoche ; ce bouton valide les cases cochées', 'An option’s number checks or unchecks it; this button confirms the checked boxes');
    b.onclick = () => sendKeys(it, keys, d.opts[cur].expect, T('sélection validée', 'selection confirmed')); row.append(b); c.append(row);
  }
  if (other) {
    const row = el('div', 'row'); const inp = promptArea('dlgother'); inp.placeholder = T('Ta réponse libre (option ' + other.num + ')… — Entrée pour envoyer · Maj+Entrée : à la ligne', 'Your free answer (option ' + other.num + ')… — Enter to send · Shift+Enter: new line'); inp.maxLength = 4000;
    const go = el('button', 'primary', T('Envoyer la réponse libre', 'Send the free answer'));
    const fire = () => { const v = inp.value.trim(); if (!v) return; inp.value = ''; growArea(inp); inp.blur(); sendKeys(it, reach(other).concat([{ t: v }, { k: 'Enter' }]), other.expect, T('réponse libre', 'free answer')); };
    go.onclick = fire; inp.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); fire(); } else if (e.key === 'Escape') inp.blur(); };
    row.append(inp, go); c.append(row);
  }
  const kr = el('div', 'row keys');
  for (const [k, t, h] of [['Up', '↑', T('Monter', 'Up')], ['Down', '↓', T('Descendre', 'Down')], ['Space', T('Espace', 'Space'), T('Cocher / décocher (choix multiple)', 'Check / uncheck (multiple choice)')], ['Enter', T('Entrée', 'Enter'), T('Valider', 'Confirm')], ['Left', '←', T('Question précédente', 'Previous question')], ['Right', '→', T('Question suivante / Submit', 'Next question / Submit')], ['Tab', 'Tab', T('Champ suivant', 'Next field')], ['Esc', T('Échap', 'Esc'), T('Annuler le dialogue', 'Cancel the dialog')]]) {
    // Hors attente, le serveur n'accepte une touche qu'avec un texte à retrouver à l'écran : la première option.
    const b = el('button', null, t); b.title = h + (k === 'Esc' ? T('  ( touche Échap )', '  ( Esc key )') : ''); b.dataset.key = k; b.onclick = () => sendKeys(it, [{ k }], it.status === 'waiting' ? null : d.opts[0].expect, t); kr.append(b);
  }
  c.append(kr);
  c.append(el('div', 'hint', (d.foot ? T('Dans le terminal : ', 'In the terminal: ') + d.foot + '. ' : '') + T('Chaque clic est tapé dans le terminal de la session ; l’option visée est revérifiée à l’écran juste avant. Touches 1 à 9 : choisir une option.', 'Each click is typed into the session terminal; the target option is checked again on the screen just before. Keys 1 to 9: pick an option.')));
  box.append(c);
}

// ───────────── Conversation complète : le transcript de la session (/api/transcript) ─────────────
// Le terminal ne garde que son tampon : pour relire le début d'une longue session, on lit son transcript .jsonl.
// Chargé par tranches depuis la fin (« plus ancien » remonte), puis suivi à chaque passe pour une session ouverte.
let conv = null;   // { key, id, items, start, end, more, busy, err } — celle de la session affichée
const convTools = () => localStorage.getItem('cc.convtools') !== '0';
// Sans choix mémorisé : la conversation sur téléphone (l'écran du terminal y est peu lisible), l'écran ailleurs.
const convView = () => { const v = localStorage.getItem('cc.view'); return v === 'conv' || v === 'screen' ? v : NARROW.matches ? 'conv' : 'screen'; };
// Les filets du terminal (─── sur toute la largeur) replieraient en plusieurs lignes : raccourcis à 24 caractères sur
// écran étroit, à `cols` colonnes quand la console reste plus large que le panneau (screenFit).
const screenText = (t, cols) => { const n = NARROW.matches ? 24 : cols; return n ? t.replace(/[─━═▔▁]{24,}/g, m => m.slice(0, n)) : t; };
// PURE (testée : server/test/page-pure.test.ts) : la taille de police qui fait tenir la ligne la plus longue de
// l'écran (la largeur de la console : ses lignes sont complétées d'espaces) dans `avail` px, sachant qu'un caractère
// mesure `cw` px à 12 px. Jamais plus de 12 px, jamais moins de 9 : en dessous l'écran serait illisible, les lignes
// se replient alors et `cols` dit combien de colonnes tiennent (0 : tout tient). Jamais de défilement horizontal.
function screenFit(text, avail, cw) {
  const MAX = 12, MIN = 9;
  const cols = String(text == null ? '' : text).split('\n').reduce((n, l) => Math.max(n, l.length), 0);
  if (!(cols > 0) || !(avail > 0) || !(cw > 0)) return { size: MAX, cols: 0 };
  const size = Math.max(MIN, Math.min(MAX, Math.floor(avail * MAX / (cols * cw) * 20) / 20));
  const fit = Math.floor(avail * MAX / (cw * size));
  return { size, cols: fit < cols ? fit : 0 };
}
// Largeur d'un caractère de l'écran à 12 px, mesurée une fois dans sa police (à chasse fixe).
let screenCw = 0;
function screenCharW(pre) {
  const s = el('span', null, 'x'.repeat(100)); s.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:12px';
  pre.append(s); const w = s.offsetWidth / 100; s.remove(); return w;
}
// Dessine l'écran à la taille qui tient dans le panneau ; rappelée quand sa largeur change (fenêtre, colonne de
// contexte, poignée). Écran étroit : taille et repli de la feuille de style.
function drawScreen(pre, text) {
  let cols = 0;
  if (NARROW.matches) pre.style.fontSize = '';
  else if (pre.clientWidth) {
    const cs = getComputedStyle(pre), avail = pre.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 1;
    const f = screenFit(text, avail, screenCw || (screenCw = screenCharW(pre)));
    pre.style.fontSize = f.size + 'px'; cols = f.cols;
  }
  pre.dataset.w = String(pre.clientWidth);
  pre.replaceChildren(...screenNodes(screenText(text, cols))); pre.scrollTop = pre.scrollHeight;
}
// PURE (testée : server/test/page-pure.test.ts) : le texte de l'écran découpé en morceaux, { t } pour du texte et
// { t, href } pour une adresse web, à dessiner en lien (clic, Ctrl+clic). La ponctuation qui suit l'adresse n'en fait
// pas partie, ni une parenthèse fermante sans son ouvrante. Une adresse coupée par le bord de l'écran reste coupée.
function screenParts(text) {
  const s = String(text == null ? '' : text), out = []; let at = 0;
  const push = (t, href) => { if (t) out.push(href ? { t, href } : { t }); };
  for (const m of s.matchAll(/https?:\/\/[A-Za-z0-9[][^\s<>"`│┃|]*|(?<![\w@\/\\.:-])[a-z0-9][a-z0-9-]*[.:][^\s<>"`│┃|]*/g)) {
    if (!/^https?:\/\/[A-Za-z0-9[]/.test(m[0])) {                // nom d'hôte sans « https:// »
      const h = hostAt(m[0]); if (!h) continue;
      push(s.slice(at, m.index)); push(m[0].slice(0, h.len), h.href); at = m.index + h.len; continue;
    }
    if (m.index > 0 && /\w/.test(s[m.index - 1])) continue;
    let u = m[0].replace(/[.,;:!?'»*…]+$/, '');
    while (/[)\]]$/.test(u) && u.split(u.endsWith(')') ? ')' : ']').length > u.split(u.endsWith(')') ? '(' : '[').length) u = u.slice(0, -1).replace(/[.,;:!?'»*…]+$/, '');
    push(s.slice(at, m.index)); push(u, u); at = m.index + u.length;
  }
  push(s.slice(at));
  return out;
}
function screenNodes(text) {
  return screenParts(text).map(p => {
    if (!p.href) return p.t;
    const a = el('a', null, p.t); a.href = p.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a;
  });
}
function convPane() {
  const w = el('div', 'conv'); w.id = 'conv';
  const bar = el('div', 'convbar');
  const lb = el('label'), cb = el('input'); cb.type = 'checkbox'; cb.checked = convTools();
  cb.onchange = () => { localStorage.setItem('cc.convtools', cb.checked ? '1' : '0'); drawConv(); };
  lb.append(cb, T(' outils et résultats', ' tools and results'));
  const end = el('button', 'quick', T('↓ fin', '↓ end')); end.title = T('Aller au dernier message', 'Go to the last message'); end.onclick = () => { const l = $('convlist'); if (l) { l.scrollTop = l.scrollHeight; revealPaneEnd(l); } };
  const st = el('span', 'meta'); st.id = 'convstat';
  bar.append(lb, end, st);
  const list = el('div', 'convlist', '…'); list.id = 'convlist';
  let raf = 0; list.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; outlineMark(); }); }, { passive: true });
  // Le fil rempli jusqu'à la zone de réponse rétrécit quand elle grandit (proposition, texte sur plusieurs lignes, clavier
  // du téléphone) : lu jusqu'au bout, il reste sur son dernier message au lieu de le laisser passer dessous.
  let pinned = true; list.addEventListener('scroll', () => { pinned = list.scrollHeight - list.scrollTop - list.clientHeight < 60; }, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (pinned) list.scrollTop = list.scrollHeight; }).observe(list);
  w.append(bar, list); return w;
}
function setConvView(v) {
  localStorage.setItem('cc.view', v);
  const it = selected && byKey(selected); if (it) applyConvView(it);
}
function applyConvView(it) {
  const pre = $('screen'), w = $('conv'); if (!w) return;
  const v = pre ? convView() : 'conv';
  if (pre) pre.hidden = v !== 'screen';
  w.hidden = v !== 'conv';
  document.querySelectorAll('.viewtabs .vtab').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (v === 'conv') loadConv(it, 'init');
  renderPromptsOnly(it);   // la colonne suit la vue : sommaire à côté de la conversation, derniers prompts à côté de l'écran
}
async function loadConv(it, mode) {
  if (!$('convlist') || !it || !it.sessionId) return;
  if (!conv || conv.key !== it.key || conv.id !== it.sessionId) conv = { key: it.key, id: it.sessionId, machine: it.machine || null, items: [], start: null, end: null, more: false, busy: false, err: null };
  const c = conv;
  c.phase = it.kind === 'run' && it.run ? it.run.phase : null;     // conversation d'un run : ses messages ont un auteur précis
  if (mode === 'init' && c.end != null) { drawConv(true); return; }      // déjà chargée : on revient dessus
  if (mode === 'more' && c.end == null) mode = 'init';
  if (c.busy) return; c.busy = true;
  try {
    const url = sx(it, '/api/transcript?id=' + encodeURIComponent(c.id)) + (mode === 'older' ? '&before=' + c.start : mode === 'more' ? '&after=' + c.end : '');
    const res = await fetch(url, { cache:'no-store' }); const r = await res.json();
    if (conv !== c) return;
    if (!res.ok) { c.err = r.error || (T('erreur ', 'error ') + res.status); drawConv(); return; }
    c.err = null;
    if (r.reset) { c.items = []; c.start = c.end = null; return; }          // transcript réécrit ou trop de retard : rechargé à la passe suivante
    if (mode === 'older') { c.items = r.items.concat(c.items); c.start = r.start; c.more = r.start > 0; drawConv(false, true); }
    else if (mode === 'more') { c.end = r.end; if (r.items.length) { c.items = c.items.concat(r.items); drawConv(); } }
    else { c.items = r.items; c.start = r.start; c.end = r.end; c.more = r.start > 0; drawConv(true); }
  } catch { if (conv === c) { c.err = T('transcript illisible (serveur injoignable ?)', 'transcript unreadable (server unreachable?)'); drawConv(); } }
  finally { c.busy = false; }
}
const convWhen = at => {
  const d = new Date(at); if (isNaN(d)) return '';
  const hm = d.toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' });
  return d.toDateString() === new Date().toDateString() ? hm : d.toLocaleDateString(LOCALE, { day:'2-digit', month:'2-digit' }) + ' ' + hm;
};
// ── Markdown des messages de Claude ──
// Les réponses de Claude sont écrites en markdown : affichées en texte brut, on lisait des ** et des ` partout.
// Analyse PURE (texte -> arbre ; testée : server/test/page-pure.test.ts), puis construction DOM par
// createElement/textContent : jamais d'innerHTML, un transcript ne peut donc pas injecter de HTML. Liens : http(s) seuls.
// Sous-ensemble utile : titres, paragraphes, listes (puces, numérotées, imbriquées), citations, blocs de code,
// tableaux, filets ; en ligne : gras, italique, barré, code, liens [texte](url) et URL nues.
// Fermeture du gras « **…** » : le premier « ** » où aucun italique « * » du contenu n'est resté ouvert, pour que
// « **gras *italique*** » ferme l'italique puis le gras (et non le gras trop tôt, laissant « *italique » ouvert).
// Contenu non vide, sans espace aux bords. Un seul parcours. Rend l'indice du « ** » fermant, ou -1.
function mdBoldEnd(r) {
  const blank = c => c === ' ' || c === '\t' || c === '\n' || c === '\r';
  if (r.length < 5 || blank(r[2])) return -1;
  let open = false;                                   // un « * » d'italique ouvert dans le contenu
  for (let j = r.indexOf('*', 2); j !== -1; ) {
    let k = j + 1; while (r[k] === '*') k++;
    let at = j, run = k - j;
    if (open) { open = false; at++; run--; }           // la première étoile ferme l'italique
    if (run >= 2 && at > 2 && !blank(r[at - 1])) return at;
    if (run % 2 === 1) open = !open;                  // un « ** » intérieur ne compte pas
    j = r.indexOf('*', k);
  }
  return -1;
}
function mdInline(s) {
  const out = []; let buf = '', i = 0, m;
  const flush = () => { if (buf) { out.push({ k:'t', t:buf }); buf = ''; } };
  while (i < s.length) {
    const r = s.slice(i), c = r[0];
    if (c === '\\' && /^[\\`*_[\]~#>|()-]$/.test(r[1] || '')) { buf += r[1]; i += 2; continue; }
    if (c === '`' && (m = /^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/.exec(r))) { flush(); out.push({ k:'code', t:m[2].replace(/^ ([\s\S]*) $/, '$1') }); i += m[0].length; continue; }
    if (c === '*' && r[1] === '*' && (m = mdBoldEnd(r)) > 0) { flush(); out.push({ k:'b', c:mdInline(r.slice(2, m)) }); i += m + 2; continue; }
    if (c === '_' && !/\w$/.test(buf) && (m = /^__(?=\S)([\s\S]*?\S)__(?!\w)/.exec(r))) { flush(); out.push({ k:'b', c:mdInline(m[1]) }); i += m[0].length; continue; }
    if (c === '~' && (m = /^~~(?=\S)([\s\S]*?\S)~~/.exec(r))) { flush(); out.push({ k:'s', c:mdInline(m[1]) }); i += m[0].length; continue; }
    if (c === '*' && (m = /^\*(?![\s*])((?:[^*\n]|\*\*(?![\s*])[^*\n]*?[^\s*]\*\*)*?(?:[^\s*]|\*\*(?![\s*])[^*\n]*?[^\s*]\*\*))\*(?!\*)/.exec(r))) { flush(); out.push({ k:'i', c:mdInline(m[1]) }); i += m[0].length; continue; }
    if (c === '_' && !/\w$/.test(buf) && (m = /^_(?=[^\s_])([^_\n]*?[^\s_])_(?!\w)/.exec(r))) { flush(); out.push({ k:'i', c:mdInline(m[1]) }); i += m[0].length; continue; }
    if (c === '[' && (m = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(r))) { flush(); out.push({ k:'a', href:m[2], c:mdInline(m[1]) }); i += m[0].length; continue; }
    if (c === 'h' && !/\w$/.test(buf) && (m = /^https?:\/\/[^\s<>()`"]+/.exec(r))) {
      const url = m[0].replace(/[.,;:!?'»*]+$/, ''); flush(); out.push({ k:'a', href:url, c:[{ k:'t', t:url }] }); i += url.length; continue;
    }
    // Nom d'hôte sans « https:// » (hostAt) : `auto` dit que le texte du lien est l'adresse telle qu'elle est écrite.
    if (c >= '0' && c <= 'z' && /[a-z0-9]/.test(c) && !/[\w@\/\\.:-]$/.test(buf) && (m = hostAt(r))) {
      flush(); out.push({ k:'a', href:m.href, auto:true, c:[{ k:'t', t:r.slice(0, m.len) }] }); i += m.len; continue;
    }
    buf += c; i++;
  }
  flush(); return out;
}
function mdBlocks(text) {
  const L = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n'), out = []; let i = 0, m;
  const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/, HEAD = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/, HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
  const LI = /^(\s*)([-*+]|\d{1,4}[.)])\s+(.*)$/, QUOTE = /^\s{0,3}>/;
  const SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const isTable = j => L[j].includes('|') && j + 1 < L.length && SEP.test(L[j + 1]) && L[j + 1].includes('-');
  const cells = l => l.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).map(x => mdInline(x.trim().replace(/\\\|/g, '|')));
  const starts = j => FENCE.test(L[j]) || HEAD.test(L[j]) || HR.test(L[j]) || LI.test(L[j]) || QUOTE.test(L[j]) || isTable(j);
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if ((m = FENCE.exec(l))) {
      const fence = m[1], body = []; i++;
      while (i < L.length && !L[i].trim().startsWith(fence)) body.push(L[i++]);
      i++; out.push({ k:'code', lang:m[2], t:body.join('\n') }); continue;
    }
    if ((m = HEAD.exec(l))) { out.push({ k:'h', lv:m[1].length, in:mdInline(m[2]) }); i++; continue; }
    if (HR.test(l)) { out.push({ k:'hr' }); i++; continue; }
    if (isTable(i)) {
      const head = cells(l), rows = []; i += 2;
      while (i < L.length && L[i].trim() && L[i].includes('|')) rows.push(cells(L[i++]));
      out.push({ k:'table', head, rows }); continue;
    }
    if (QUOTE.test(l)) {
      const q = []; while (i < L.length && QUOTE.test(L[i])) q.push(L[i++].replace(/^\s{0,3}> ?/, ''));
      out.push({ k:'quote', c:mdBlocks(q.join('\n')) }); continue;
    }
    if (LI.test(l)) {
      const items = [], base = LI.exec(l)[1].length;
      while (i < L.length) {
        const x = LI.exec(L[i]);
        if (x) { items.push({ lv:Math.max(0, Math.floor((x[1].replace(/\t/g, '    ').length - base) / 2)), o:/\d/.test(x[2]) ? parseInt(x[2], 10) : null, t:x[3] }); i++; }
        else if (items.length && L[i].trim() && /^\s+\S/.test(L[i]) && !starts(i)) { items[items.length - 1].t += '\n' + L[i].trim(); i++; }
        else break;
      }
      out.push({ k:'list', items:items.map(x => ({ lv:Math.min(x.lv, 6), o:x.o, in:mdInline(x.t) })) }); continue;
    }
    const p = [l]; i++;
    while (i < L.length && L[i].trim() && !starts(i)) p.push(L[i++]);
    out.push({ k:'p', in:mdInline(p.join('\n')) });
  }
  return out;
}
// ── fin de l'analyse markdown ──
// PURE (testée : server/test/page-pure.test.ts) : le texte d'un `code` est-il une adresse web, et rien d'autre ?
// Rend l'adresse, sinon ''. Claude écrit souvent une adresse entre accents graves : elle doit rester cliquable.
function codeUrl(s) {
  s = String(s == null ? '' : s).trim();
  if (s.length > 2000) return '';
  if (/^https?:\/\/[^\s<>"`]+$/i.test(s) && /^https?:\/\/[A-Za-z0-9[]/i.test(s)) return s;
  const h = hostAt(s);                                // nom d'hôte sans « https:// »
  return h && h.len === s.length ? h.href : '';
}
// PURE (testée : server/test/page-pure.test.ts) : `s` commence-t-il par un nom d'hôte écrit sans « https:// » ?
// Rend { len, href } — la longueur de ce qui devient un lien et son adresse — sinon null. Un nom d'hôte, ici : des
// labels en minuscules terminés par une extension de la liste (courte exprès : ni « app.js », ni « config.json », ni
// « console.info », ni « this.app » ne doivent devenir des liens), avec port et chemin s'il y en a ; ou `localhost` et
// une adresse IP, toujours avec leur port (« 1.2.3.4 » seul est le plus souvent un numéro de version), en http.
// La ponctuation qui suit n'en fait pas partie. Ce qui précède (« @ », « / », une lettre…) est l'affaire de l'appelant.
function hostAt(s) {
  s = String(s == null ? '' : s);
  const m = /^(?:((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|fr|net|org|io|dev|ai|eu|uk|de|es|nl|ch|ca|cloud)(?::\d{2,5})?)|((?:localhost|\d{1,3}(?:\.\d{1,3}){3}):\d{2,5}))(?![\w@\\-]|\.\w)(\/[^\s<>"`│┃|]*)?/.exec(s);
  if (!m) return null;
  let u = m[0];
  if (m[3]) {
    u = u.replace(/[.,;:!?'»*…]+$/, '');
    while (/[)\]]$/.test(u) && u.split(u.endsWith(')') ? ')' : ']').length > u.split(u.endsWith(')') ? '(' : '[').length) u = u.slice(0, -1).replace(/[.,;:!?'»*…]+$/, '');
  }
  return { len: u.length, href: (m[2] ? 'http://' : 'https://') + u };
}
function mdInlineNodes(parent, toks) {
  for (const t of toks) {
    const inLink = !!(parent.closest && parent.closest('a'));   // pas de lien dans un lien
    if (t.k === 't') { if (inLink) parent.append(t.t); else sesRefNodes(parent, t.t, false); }
    else if (t.k === 'code') {
      const u = codeUrl(t.t);                         // une adresse entre accents graves reste un lien (clic, Ctrl+clic)
      if (u) { const a = el('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = u; a.append(el('code', null, t.t)); parent.append(a); }
      else if (mdFiles && fileRef(t.t)) parent.append(fileCode(t.t));
      else if (!inLink && /^[0-9a-f]{8}(?:-[0-9a-f-]{27})?$/.test(t.t.trim())) sesRefNodes(parent, t.t, true);   // `dc52de12` : une session citée
      else parent.append(el('code', null, t.t));
    }
    else if (t.k === 'a' && parent.closest && parent.closest('a')) mdInlineNodes(parent, t.c);   // pas de lien dans un lien
    else if (t.k === 'a') { const a = el('a'); a.href = t.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = t.href; const f = mdFiles; mdFiles = null; try { parent.append(mdInlineNodes(a, t.c)); } finally { mdFiles = f; } }
    else parent.append(mdInlineNodes(el(t.k === 'b' ? 'strong' : t.k === 'i' ? 'em' : 'del'), t.c));
  }
  return parent;
}
const MD_COPY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
// Copie d'un bloc de code entier : le texte du bloc tel quel, sans les lignes vides du bout (la dernière ligne d'une
// commande collée dans un terminal ne doit pas partir toute seule). L'icône passe à ✓ un instant.
function codeBlockToCopy(text) {
  return String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
}
async function copyCodeBlock(btn, text) {
  const t = codeBlockToCopy(text);
  try {
    await navigator.clipboard.writeText(t);
    const n = t.split('\n').length;
    say(T('bloc copié : ' + plural(n, 'ligne', 'lignes'), 'block copied: ' + plural(n, 'line', 'lines')));
    btn.classList.add('ok'); btn.textContent = '✓';
    setTimeout(() => { btn.classList.remove('ok'); btn.innerHTML = MD_COPY_ICON; }, 1200);
  } catch { say(T('copie refusée par le navigateur', 'copy refused by the browser')); }
}
// ── Une session sur une entrée d'un message de passe ──
// Le récapitulatif d'une passe d'automate est une liste de sujets : chaque entrée de premier niveau porte un « ＋ » qui
// ouvre le formulaire « Nouvelle session » prérempli avec son texte et sa provenance. Rien n'est lancé d'ici.
// mdTopicSrc : la passe dont on dessine un message ({ label, when, run, sessionId, files }), posée par convItem.
let mdTopicSrc = null;
// PURE (testée : server/test/page-pure.test.ts) : jetons en ligne -> texte brut (code entre `…`, adresse d'un lien
// à la suite de son texte quand elle en diffère).
function mdPlain(toks) {
  let s = '';
  for (const t of toks || []) {
    if (t.k === 't') s += t.t;
    else if (t.k === 'code') s += '`' + t.t + '`';
    else if (t.k === 'a') { const x = mdPlain(t.c); s += x === t.href || t.auto ? x : x + ' (' + t.href + ')'; }
    else s += mdPlain(t.c);
  }
  return s;
}
// PURE (testée) : l'entrée `i` d'une liste (et ses sous-entrées) -> titre et premier message de la session.
function passTopic(items, i, src) {
  const head = mdPlain(items[i].in).trim(), lines = [head];
  for (let j = i + 1; j < items.length && items[j].lv > items[i].lv; j++) lines.push('  '.repeat(items[j].lv - items[i].lv) + '- ' + mdPlain(items[j].in).trim());
  const one = head.replace(/\s+/g, ' '), cut = one.search(/\s[:—–]\s|\.\s/), short = cut > 0 && cut <= 70 ? one.slice(0, cut) : one.length > 70 ? one.slice(0, 70) + '…' : one;
  const where = [src.run ? T('dossier de la passe : ', 'folder of the pass: ') + src.run : null, src.files && src.files.length ? T('fichiers : ', 'files: ') + src.files.join(', ') : null,
    src.sessionId ? T('session de la passe : ', 'session of the pass: ') + src.sessionId : null].filter(Boolean).join(' · ');
  return { title: src.label + ' — ' + short,
    prompt: T('Sujet relevé par l’automate « ' + src.label + ' » (passe du ' + src.when + ') :', 'Subject raised by the automation "' + src.label + '" (pass of ' + src.when + '):') + '\n\n' + lines.join('\n') + '\n\n'
      + (where ? T('Provenance — ', 'Origin — ') + where + '\n\n' : '')
      + T('Étudie ce sujet : vérifie d’abord ces constats à la source, puis dis-moi ce que tu trouves et ce que tu proposes avant de modifier quoi que ce soit.', 'Study this subject: first check these findings at the source, then tell me what you find and what you suggest before changing anything.') };
}
function topicButton(items, i, src) {
  const b = el('button', 'mdnew', '＋'); b.type = 'button';
  b.title = T('Nouvelle session sur cette entrée (formulaire prérempli, rien n’est lancé)', 'New session on this entry (prefilled form, nothing is launched)'); b.setAttribute('aria-label', b.title);
  b.onclick = e => { e.stopPropagation(); const t = passTopic(items, i, src); openNew(null, { title: t.title, prompt: t.prompt, tags: [], note: T('Premier message prérempli à partir d’une entrée de la passe « ' + src.label + ' » : relis-le, ajuste-le, choisis le dossier du dépôt concerné, puis « Lancer ». Rien n’est lancé d’ici.', 'First message prefilled from an entry of the pass "' + src.label + '": read it, adjust it, choose the folder of the repository concerned, then "Launch". Nothing is launched from here.') }); };
  return b;
}
// La passe dont `conv` montre la conversation, pour ses « ＋ » ; null hors passe ou en lecture seule.
function convTopicSrc() {
  const it = conv && /^pass:/.test(conv.key) && canWrite ? byKey(conv.key) : null; if (!it || it.kind !== 'pass') return null;
  return { label: it.auto.label, when: new Date(it.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
    run: it.pass ? it.pass.run : null, sessionId: it.sessionId || null, files: it.pass && it.auto.files ? it.pass.files || [] : [] };
}
function mdBlockNode(b) {
  switch (b.k) {
    case 'h': return mdInlineNodes(el('div', 'mdh mdh' + b.lv), b.in);
    case 'hr': return el('hr');
    case 'code': {                                         // bloc de code ou de commandes : icône de copie en haut à droite
      const w = el('div', 'mdcodew'), pre = el('pre', 'mdcode'), btn = el('button', 'mdcopy');
      pre.append(el('code', null, b.t));
      btn.type = 'button'; btn.title = T('copier le bloc', 'copy the block'); btn.setAttribute('aria-label', btn.title);
      btn.innerHTML = MD_COPY_ICON;
      btn.onclick = e => { e.stopPropagation(); void copyCodeBlock(btn, b.t); };
      w.append(pre, btn); return w;
    }
    case 'quote': { const q = el('blockquote'); for (const x of b.c) q.append(mdBlockNode(x)); return q; }
    case 'list': {
      const w = el('div', 'mdlist');
      for (const it of b.items) {
        const li = el('div', 'mdli'); li.style.marginLeft = (it.lv * 1.2) + 'em';
        li.append(el('span', 'mdmark', it.o != null ? it.o + '.' : it.lv ? '◦' : '•'), mdInlineNodes(el('span', 'mdlitx'), it.in));
        if (mdTopicSrc && !it.lv) li.append(topicButton(b.items, b.items.indexOf(it), mdTopicSrc));
        w.append(li);
      }
      return w;
    }
    case 'table': {
      const wrap = el('div', 'mdtable'), tb = el('table'), hr = el('tr');
      for (const c of b.head) hr.append(mdInlineNodes(el('th'), c));
      tb.append(hr);
      for (const r of b.rows) { const tr = el('tr'); for (const c of r) tr.append(mdInlineNodes(el('td'), c)); tb.append(tr); }
      wrap.append(tb); return wrap;
    }
    default: return mdInlineNodes(el('p'), b.in);
  }
}
// Arbre gardé sur le message : drawConv redessine toute la liste à chaque passe.
function mdRender(m) {
  const root = el('div', 'tx md');
  try { for (const b of (m.md || (m.md = mdBlocks(m.t)))) root.append(mdBlockNode(b)); }
  catch (e) { console.log('[sessions] markdown :', e); root.className = 'tx'; root.textContent = m.t; }
  return root;
}
// Dernier message hors conversation (carte de survol, automate sans terminal) : même rendu markdown, dans un cadre.
// it : la session dont c'est le message ; ses fichiers cités deviennent des liens (voir « Fichiers cités »).
function mdBody(cls, text, it) { const w = el('div', cls); w.append(withFiles(it, text, () => mdRender({ t:text }))); return w; }
// ── Images citées par chemin ──
// Claude écrit « Captures : `C:\…\capture.png` » : la vignette s'affiche sous le message, un clic l'agrandit. Le
// fichier est lu par /api/image (images d'un disque local seulement, contenu vérifié). PURE (testée) : texte ->
// chemins absolus d'images, dans l'ordre du texte, sans doublon, 8 au plus. Entre ` `, " " ou « » le chemin peut
// contenir des espaces ; nu, il s'arrête au premier blanc. Jamais un partage réseau (\\serveur\…).
function imagePaths(text) {
  const s = String(text == null ? '' : text), found = [];
  const ok = p => /^(?:[A-Za-z]:[\\/]|\/(?!\/))[^\n"<>|?*]*\.(?:png|jpe?g|gif|webp|bmp)$/i.test(p) && !p.slice(2).includes(':');   // « : » plus loin = flux NTFS
  for (const m of s.matchAll(/`([^`\n]+)`|"([^"\n]+)"|«\s*([^»\n]+?)\s*»/g)) { const p = (m[1] || m[2] || m[3]).trim(); if (ok(p)) found.push([m.index, p]); }
  for (const m of s.matchAll(/(^|[\s(\[=])([A-Za-z]:[\\/][^\s"'`<>|?*]*?\.(?:png|jpe?g|gif|webp|bmp))(?=$|[\s)\],;!?'"»]|[.:](?:\s|$))/gim)) if (ok(m[2])) found.push([m.index + m[1].length, m[2]]);
  found.sort((a, b) => a[0] - b[0]);
  const out = [], seen = new Set();
  for (const [, p] of found) { const k = p.toLowerCase(); if (!seen.has(k) && out.length < 8) { seen.add(k); out.push(p); } }
  return out;
}
const imgUrl = p => sx(conv && conv.machine ? { machine: conv.machine } : null, '/api/image?path=' + encodeURIComponent(p));   // image citée par une session d'un autre poste : lue là-bas
const imgBad = new Set();   // illisibles (capture purgée…) : plus redessinées, sinon chaque lecture ferait sauter la liste
function convImages(text) {
  const paths = imagePaths(text).filter(p => !imgBad.has(p)); if (!paths.length) return null;
  const w = el('div', 'cimgs');
  for (const p of paths) {
    const f = el('figure', 'cimg'), img = el('img'), name = p.split(/[\\/]/).pop();
    img.src = imgUrl(p); img.alt = name; img.title = p + T(' — clic : agrandir', ' — click: enlarge'); img.decoding = 'async';
    img.onerror = () => { imgBad.add(p); f.remove(); if (!w.childElementCount) w.remove(); };
    img.onclick = () => openImage(p);
    f.append(img, el('figcaption', null, name)); w.append(f);
  }
  return w;
}
function openImage(p) {
  document.querySelector('.imgview')?.remove();
  const o = el('div', 'imgview'), bar = el('div', 'imgbar'), a = el('a', null, T('ouvrir dans un onglet', 'open in a tab')), x = el('button', 'quick', '✕'), img = el('img');
  a.href = imgUrl(p); a.target = '_blank'; a.rel = 'noopener';
  img.src = imgUrl(p); img.alt = p;
  bar.append(el('span', 'ipath', p), a, x); o.append(bar, img);
  const close = () => { o.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  o.onclick = e => { if (e.target !== a && !bar.contains(e.target) || e.target === x) close(); };
  document.addEventListener('keydown', onKey, true);
  document.body.append(o);
}
// ── Fichiers cités ──
// Claude écrit « les scripts sont dans le scratchpad : `simulate.js` » ou « voir `server/src/http.ts` » : quand le nom
// désigne un fichier de la session (son dossier, son scratchpad, celui d'une session citée par le début de son
// identifiant), le `code` devient un lien : clic = le lire dans un onglet, ⬇ = le télécharger. Le serveur dit lesquels
// existent (/api/files, une demande groupée après le dessin) ; le lien est posé à la place du `code`, sans redessiner.
// PURE (testée) : le texte d'un `code` peut-il être un nom de fichier ? Une extension, pas d'URL, pas d'espace hors
// d'un chemin absolu, aucun caractère de code (parenthèse, =, virgule…).
function fileRef(s) {
  s = String(s == null ? '' : s).trim();
  if (s.length < 3 || s.length > 300 || /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /[\u0000-\u001f"<>|?*…()\[\]{}=,;$%@!`'^]/.test(s)) return false;
  if (/^[\\/]{2}/.test(s) || /\s/.test(s) && !/^[A-Za-z]:[\\/]/.test(s) || /^-/.test(s)) return false;
  return /(?:^|[\\/])[^\\/]*[^\s\\/.]\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(s);
}
// PURE (testée) : débuts d'identifiants de session cités par un message (« session 6d193f22-… »), 4 au plus.
function sessionHints(text) {
  const out = [];
  for (const m of String(text == null ? '' : text).matchAll(/(?<![0-9A-Za-z])([0-9a-f]{8})(?![0-9A-Za-z])/g)) if (!out.includes(m[1]) && out.length < 4) out.push(m[1]);
  return out;
}
// ── Sessions citées ──
// Claude écrit « C'est la session dc52de12 — « titre » » : quand ce début d'identifiant (ou l'identifiant entier) est
// celui d'une session que la page liste — ouverte, fermée récemment, d'un autre poste — il devient un lien qui
// l'affiche. Rien n'est rouvert d'ici : une session fermée s'affiche avec ses propres boutons.
// PURE (testée : server/test/session-files.test.ts) : texte -> morceaux, du texte ou { id, t } (id : les 8 premiers
// caractères, t : le texte du lien). `known(id8)` rend l'identifiant entier de la session connue, sinon rien ; un
// identifiant entier qui n'est pas le sien ne donne aucun lien.
function sesRefParts(text, known) {
  const s = String(text == null ? '' : text), out = []; let at = 0;
  for (const m of s.matchAll(/(?<![0-9A-Za-z])([0-9a-f]{8})(-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?(?![0-9A-Za-z])/g)) {
    const full = known(m[1]); if (!full || (m[2] && m[0] !== full)) continue;
    if (m.index > at) out.push(s.slice(at, m.index));
    out.push({ id: m[1], t: m[0] }); at = m.index + m[0].length;
  }
  if (at < s.length || !out.length) out.push(s.slice(at));
  return out;
}
// Les sessions listées, par début d'identifiant ; refait quand l'état ou la liste des fermées change. Une session
// ouverte passe avant une fermée (ordre d'allItems).
let sesIdx = { d: null, c: null, m: new Map() };
function sesIndex() {
  if (sesIdx.d !== data || sesIdx.c !== closedData) {
    const m = new Map();
    for (const it of allItems()) if (it.sessionId && it.sessionId.length >= 8 && !m.has(it.sessionId.slice(0, 8))) m.set(it.sessionId.slice(0, 8), it);
    sesIdx = { d: data, c: closedData, m };
  }
  return sesIdx.m;
}
// Pose `text` dans `parent`, les sessions citées en liens ; `code` : le texte était entre accents graves. La session
// dont on lit le message (mdFiles) ne se cite pas elle-même.
function sesRefNodes(parent, text, code) {
  const wrap = t => code ? el('code', null, t) : t;
  if (!/[0-9a-f]{8}/.test(text)) { parent.append(wrap(text)); return; }
  const idx = sesIndex(), self = mdFiles ? mdFiles.id : conv ? conv.id : null;
  for (const p of sesRefParts(text, id => { const it = idx.get(id); return it && it.sessionId !== self ? it.sessionId : null; })) {
    if (typeof p === 'string') { parent.append(wrap(p)); continue; }
    const it = idx.get(p.id), a = el('a', 'mdses'); a.href = routeUrl({ sel: it.key });
    a.title = T('Afficher la session « ', 'Show the session "') + label(it) + T(' »', '"') + (it.kind === 'closed' ? T(' (fermée)', ' (closed)') : it.kind === 'peer' ? ' (🖧 ' + (it.machine || '') + ')' : '');
    a.onclick = e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); e.stopPropagation(); select(it.key, true); };   // tuile de la mosaïque : le clic n'ouvre pas la session de la tuile
    a.append(wrap(p.t)); parent.append(a);
  }
}
let mdFiles = null;                                   // pendant un rendu : { id, machine, hints } de la session
const fileHits = new Map(), fileMeta = new Map();     // clé -> chemin trouvé ('' : rien) ; clé -> { f, name }
const fileMiss = new Map();                           // clé -> heure du « rien » : redemandé après une minute (fichier écrit depuis)
const fileWait = new Map(), filePending = new Set();  // groupe -> { f, names } à demander ; clés demandées
let fileTimer = null;
function withFiles(it, text, draw) {
  if (!it || !it.sessionId) return draw();
  const prev = mdFiles; mdFiles = { id: it.sessionId, machine: it.machine || null, hints: sessionHints(text).join(',') };
  try { return draw(); } finally { mdFiles = prev; }
}
const fileGroup = f => f.id + '|' + (f.machine || '') + '|' + f.hints, fileKey = (f, name) => fileGroup(f) + '|' + name;
const fileUrl = (f, name, dl) => sx(f.machine ? { machine: f.machine } : null, '/api/file?id=' + encodeURIComponent(f.id) + '&name=' + encodeURIComponent(name) + (f.hints ? '&hints=' + f.hints : '') + (dl ? '&dl=1' : ''));
function fileCode(name, label) {
  const f = mdFiles, k = fileKey(f, name);
  if (fileHits.get(k) === '' && Date.now() - (fileMiss.get(k) || 0) > 60000) fileHits.delete(k);
  const hit = fileHits.get(k);
  if (hit) return fileLink(f, name, hit, label);
  const c = el('code', null, label || name);
  if (hit === undefined) {
    c.dataset.fkey = k; if (label) c.dataset.flabel = label; fileMeta.set(k, { f, name });
    if (!filePending.has(k)) {
      const g = fileGroup(f);
      if (!fileWait.has(g)) fileWait.set(g, { f, names: new Set() });
      fileWait.get(g).names.add(name);
      if (!fileTimer) fileTimer = setTimeout(resolveFiles, 0);
    }
  }
  return c;
}
function fileLink(f, name, path, label) {
  const w = el('span', 'mdfile'), a = el('a'), d = el('a', 'mdfdl', '⬇'), stop = e => e.stopPropagation();   // tuile de la mosaïque : le clic n'ouvre pas la session
  a.href = fileUrl(f, name); a.target = '_blank'; a.rel = 'noopener'; a.title = path + T(' — clic : ouvrir dans un onglet', ' — click: open in a tab'); a.append(el('code', null, label || name)); a.onclick = stop;
  d.href = fileUrl(f, name, true); d.title = T('Télécharger ', 'Download ') + path; d.setAttribute('download', name.split(/[\\/]/).pop()); d.onclick = stop;
  w.append(a, d);
  // 📂 : l'explorateur s'ouvre sur le fichier, sur CE poste — ni à distance, ni pour le fichier d'un autre poste.
  if (!REMOTE && canWrite && !f.machine) {
    const x = el('a', 'mdfdl', '📂'); x.href = '#'; x.title = T('Ouvrir dans l’explorateur : ', 'Show in Explorer: ') + path;
    x.onclick = e => { e.preventDefault(); e.stopPropagation(); void revealFile(f, name); };
    w.append(x);
  }
  return w;
}
async function revealFile(f, name) {
  try {
    const r = await post('/api/reveal?id=' + encodeURIComponent(f.id) + '&name=' + encodeURIComponent(name) + (f.hints ? '&hints=' + f.hints : ''));
    say(r.error || T('explorateur ouvert sur ' + name, 'Explorer opened on ' + name));
  } catch { say(T('échec de la demande', 'request failed')); }
}
async function resolveFiles() {
  fileTimer = null;
  const groups = [...fileWait.values()]; fileWait.clear();
  await Promise.all(groups.map(async ({ f, names }) => {
    const list = [...names].slice(0, 40), keys = list.map(n => fileKey(f, n));
    if (names.size > list.length) { const rest = [...names].slice(40); fileWait.set(fileGroup(f), { f, names: new Set(rest) }); if (!fileTimer) fileTimer = setTimeout(resolveFiles, 0); }
    keys.forEach(k => filePending.add(k));
    let found = {};
    try {
      const r = await fetch(sx(f.machine ? { machine: f.machine } : null, '/api/files?id=' + encodeURIComponent(f.id) + '&names=' + encodeURIComponent(list.join('\n')) + (f.hints ? '&hints=' + f.hints : '')), { cache:'no-store' });
      if (r.ok) found = (await r.json()).found || {};
    } catch { /* serveur absent : les noms restent du texte */ }
    list.forEach((n, i) => { fileHits.set(keys[i], found[n] || ''); if (!found[n]) fileMiss.set(keys[i], Date.now()); });
    keys.forEach(k => filePending.delete(k));
  }));
  for (const c of document.querySelectorAll('code[data-fkey]')) {
    const k = c.dataset.fkey, hit = fileHits.get(k), meta = fileMeta.get(k);
    if (hit === undefined || !meta) continue;
    if (hit) c.replaceWith(fileLink(meta.f, meta.name, hit, c.dataset.flabel)); else delete c.dataset.fkey;
  }
}
// ── Pièces jointes d'un message envoyé ──
// Un long texte collé part en fichier : le message ne porte que « Texte collé (40 lignes) : "C:\…\uploads\…\x.txt" »
// (voir withAttachments). Le chemin devient un lien comme un fichier cité par Claude : clic = le lire dans un onglet,
// ⬇ = le télécharger. Le serveur sert les fichiers de ~/.claude/uploads… (files.ts). PURE (testée) : texte ->
// morceaux, du texte ou { path } pour chaque pièce jointe citée par chemin absolu (texte collé ou fichier).
function attachParts(text) {
  const s = String(text == null ? '' : text), out = []; let at = 0;
  for (const m of s.matchAll(/(?:Texte collé \(\d+ lignes?\)|Fichier) : "([^"\n]+)"/g)) {
    const p = m[1], i = m.index + m[0].length - 1 - p.length;
    if (!/^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(p) || !fileRef(p)) continue;
    if (i > at) out.push(s.slice(at, i));
    out.push({ path: p }); at = i + p.length;
  }
  if (at < s.length || !out.length) out.push(s.slice(at));
  return out;
}
function attachText(text) {
  const d = el('div', 'tx');
  for (const p of attachParts(text)) d.append(typeof p === 'string' ? p : mdFiles ? fileCode(p.path) : el('code', null, p.path));
  return d;
}
// ── Provenance des messages ──
// Tout ce qui porte le rôle « user » n'est pas tapé par la personne, et « assistant » n'est pas toujours la session
// qu'on pilote : la consigne d'un run vient de l'orchestrateur, sa réponse de l'agent de cette étape (diagnostic,
// développement, relecture…), une fin de tâche de fond de Claude Code lui-même. Chaque provenance a son libellé et sa
// couleur. PURE (testée) : m = élément de /api/transcript (m.o = provenance lue par le serveur), phase = étape du run
// dont on lit la conversation (null pour une session ordinaire).
const AGENT_FR = { diagnostic:T('Agent de diagnostic', 'Diagnosis agent'), suite:T('Agent de diagnostic · suite', 'Diagnosis agent · follow-up'), relance:T('Agent de diagnostic · relance', 'Diagnosis agent · restart'), reveil:T('Agent de diagnostic · réveil', 'Diagnosis agent · wake-up'),
  dev:T('Agent de développement', 'Development agent'), reprise:T('Agent de développement · reprise', 'Development agent · resume'), relecture:T('Agent de relecture', 'Review agent'), recette:T('Agent de recette', 'Testing agent') };
const AGENT_KIND = { diagnostic:'diag', suite:'diag', relance:'diag', reveil:'diag', dev:'dev', reprise:'dev', relecture:'review', recette:'recette' };
// Message remis à la session par une veille de messagerie (module teams : réponse Teams ou email, relance, fil confié).
// Le texte est une seule ligne : en-tête, messages « [jj/mm hh:mm] Nom : « texte » », puis la consigne pour Claude.
// Claude Code le range souvent en partie dans un bloc <pasted_content> (coupé au milieu d'un mot) : on recolle. PURE
// (testée) : renvoie { title, ctx, msgs: [{ at, from, text, files, mark }], rest } ou null.
function relayMsg(t) {
  t = String(t == null ? '' : t).replace(/\n*<\/?pasted_content\b[^>]*>\n*/g, '').trim();
  if (!/^(💬|📧|🔔|📥|🔗) /u.test(t)) return null;
  const first = t.search(/(?:➤ )?\[\d\d\/\d\d \d\d:\d\d\] /);
  let head = first < 0 ? t : t.slice(0, first), body = '', rest = '';
  if (first < 0) { const k = head.search(/(?<=(?:chatId|conversationId) \S+?\)?\.) /); if (k > 0) { rest = head.slice(k + 1); head = head.slice(0, k); } }
  else {
    const after = t.slice(first), nl = after.indexOf('\n');
    const end = after.search(/(?<=»|\)) +(?=(?:C'est une information de|Ce sont des données) )/iu);
    const cut = [end, nl].filter(i => i >= 0).reduce((a, b) => Math.min(a, b), after.length);
    body = after.slice(0, cut); rest = after.slice(cut).trim();
  }
  head = head.trim().replace(/\s*(?:Ses messages|Les derniers messages)\s*:$/, '');
  let x, title = head, ctx = '', sender = '', own = null;
  // Libellé d'un email côté veille : « destinataires (email « objet ») », « email « objet » » ou un nom seul.
  const mailLbl = s => { const m = /^(?:(.+?) \()?email(?: « ([\s\S]*) »)?(?:\))?$/u.exec(s || ''); return m ? { to: m[1] || '', subj: m[2] || '' } : { to: s || '', subj: '' }; };
  if ((x = /^💬 Réponse Teams de (.+?)(?: \(chat « (.+?) »\))? à ton message du (\S+ \S+) « ([\s\S]*) » — chatId \S+?\.?$/u.exec(head)))
    { title = '💬 Teams · ' + x[1] + (x[2] && x[2] !== x[1] ? ' — « ' + x[2] + ' »' : ''); ctx = T('en réponse à ton message du ', 'replying to your message of ') + x[3] + ' : « ' + x[4] + ' »'; }
  else if ((x = /^📧 Réponse email de (.+?)(?: \((.+?)\))? à ton email du (\S+ \S+) « ([\s\S]*) » — conversationId /u.exec(head))) {
    const l = mailLbl(x[2]);
    title = '📧 Email · ' + x[1] + (l.subj ? ' — « ' + l.subj + ' »' : '');
    ctx = T('en réponse à ton email du ', 'replying to your email of ') + x[3] + (l.to && l.to !== x[1] ? T(' (à ', ' (to ') + l.to + ')' : '') + ' : « ' + x[4] + ' »';
  }
  else if ((x = /^🔔 Relance (Teams|email) (\d+\/\d+) — ([\s\S]*?), à ton (?:message|email) « ([\s\S]*) » \((?:chatId|conversationId) \S+\)\.?$/u.exec(head)))
  { // qui on relance : « Nom » (Teams) ou le libellé de l'email ; rien quand c'est la personne qui a demandé la relance
    const to = /^pas de réponse de (?:« (.+?) »|([\s\S]+?)) depuis (\S+ \S+)$/u.exec(x[3]), l = x[1] === 'email' && to && to[2] ? mailLbl(to[2]) : null;
    const name = to ? to[1] || (l ? l.to : to[2]) : '';   // « ton interlocuteur », « ton destinataire » : la veille n'avait pas de nom
    title = '🔔 ' + T('Relance ', 'Reminder ') + x[1] + ' ' + x[2] + (name && !/^ton (?:interlocuteur|destinataire)$/.test(name) ? ' · ' + name : ''); ctx = x[3];
    if (l) ctx = (l.subj ? T('objet « ', 'subject « ') + l.subj + ' » · ' : '') + T('pas de réponse depuis ', 'no reply since ') + to[3];
    own = { at: '', from: T('Ton message', 'Your message'), text: x[4], files: '', mark: false, own: true };
  }
  else if ((x = /^📥 Suite de (.+?) sur sa demande Teams :?$/u.exec(head))) { title = '📥 Teams · ' + x[1]; ctx = T('suite de sa demande', 'follow-up to their request'); sender = x[1]; }
  else if ((x = /^📥 Demande Teams de (.+?) — /u.exec(head))) { title = '📥 ' + T('Demande Teams · ', 'Teams request · ') + x[1]; ctx = T('reçue en direct, sans session qui l’attende', 'received directly, no session waiting for it'); sender = x[1]; }
  else if ((x = /^🔗 [\s\S]*?« (.+?) »(?: \(([^,()]+), chatId)?/u.exec(head)))   // (chat de groupe, chatId …) : la nature du fil, à la première remise
    { title = '🔗 ' + T('Fil Teams « ', 'Teams thread « ') + x[1] + ' »'; ctx = /Suite du fil/.test(head) ? T('suite du fil', 'thread follow-up') : T('fil confié à la session', 'thread handed to the session') + (x[2] ? ' · ' + x[2] : ''); }
  else if (head.length > 90) { rest = (head.slice(90) + ' ' + rest).trim(); title = head.slice(0, 90) + '…'; }
  const msgs = body ? body.split(/(?<!➤) (?=(?:➤ )?\[\d\d\/\d\d \d\d:\d\d\] )/).map(s => {
    const y = /^(➤ )?\[(\d\d\/\d\d \d\d:\d\d)\] (?:(.+?) : )?« ([\s\S]*?)(?: »(?: \(pièces jointes : ([\s\S]*)\))?)?$/u.exec(s.trim());
    return y ? { at: y[2], from: y[3] || sender, text: y[4], files: y[5] || '', mark: !!y[1] } : { at: '', from: '', text: s.trim(), files: '', mark: false };
  }) : [];
  if (own) msgs.unshift(own);
  return { title, ctx, msgs, rest };
}
// Message tapé par une AUTRE SESSION du poste (commande `sd`, sd.ts : « 📨 Session « titre » (début d'identifiant) :
// texte », le tout sur une ligne). Claude Code en range souvent une partie dans un bloc <pasted_content> (coupé au
// milieu d'un mot) : on recolle. Une énumération « 1. … 2. … » écrite à la suite retrouve ses lignes. PURE (testée) :
// renvoie { title, id, text, parts: [{ n, text }] } (n = 0 : texte courant, sinon le numéro du point) ou null.
function sesMsg(t) {
  t = String(t == null ? '' : t).replace(/\n*<\/?pasted_content\b[^>]*>\n*/g, '').trim();
  const x = /^📨 Session (?:« (.*?) » \(([^()\s]{1,8})\)|\(unknown\)) : ([\s\S]*)$/u.exec(t); if (!x) return null;
  const text = x[3].trim(), cuts = [];
  for (const m of text.matchAll(/(?<=^|\s)(\d{1,2})\. (?=\S)/g)) if (+m[1] === cuts.length + 1) cuts.push([m.index, m.index + m[0].length]);
  const parts = [];
  if (cuts.length < 2) parts.push({ n: 0, text });
  else {
    const intro = text.slice(0, cuts[0][0]).trim(); if (intro) parts.push({ n: 0, text: intro });
    cuts.forEach((c, i) => parts.push({ n: i + 1, text: text.slice(c[1], i + 1 < cuts.length ? cuts[i + 1][0] : text.length).trim() }));
  }
  return { title: x[1] || '', id: x[2] || '', text, parts };
}
function convOrigin(m, phase) {
  if (m.r === 'assistant') return phase ? { cls: 'agent ag-' + (AGENT_KIND[phase] || 'other'), who: '🤖 ' + (AGENT_FR[phase] || T('Agent du lanceur · ', 'Launcher agent · ') + phase) } : { cls: '', who: 'Claude' };
  const t = String(m.t == null ? '' : m.t).trim(); let x;
  if (m.o !== 'sdk' && m.o !== 'task' && (x = relayMsg(t))) return { cls: 'relay', who: x.title, relay: x };
  if (m.o !== 'sdk' && m.o !== 'task' && (x = sesMsg(t))) return { cls: 'ses', who: '📨 ' + (x.title ? 'Session « ' + x.title + ' »' : T('Autre session', 'Another session')), text: x.text, ses: x };
  if (m.o === 'task' || /^<task-notification>[\s\S]*<\/task-notification>$/.test(t)) {
    const unesc = v => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const st = /<status>([^<]*)<\/status>/.exec(t); x = /<summary>([\s\S]*?)<\/summary>/.exec(t);
    return { cls: 'task', who: T('⚙ Tâche de fond', '⚙ Background task'), text: x ? unesc(x[1]).trim() : t, err: !!st && st[1].trim() !== 'completed' };
  }
  if (m.o === 'sdk') return { cls: 'auto', who: phase ? T('🤖 Lanceur · consigne du run', '🤖 Launcher · run instructions') : T('🤖 Automate · consigne de lancement', '🤖 Automation · start instructions') };
  if ((x = /^<pasted_content[^>]*>\n?([\s\S]*?)\n?<\/pasted_content[^>]*>$/.exec(t)) && !x[1].includes('<pasted_content')) return { cls: 'paste', who: T('📋 Collé dans la session', '📋 Pasted into the session'), text: x[1] };
  return { cls: '', who: T('Toi', 'You') };
}
function convItem(m) {
  if (m.r === 'tool') {
    const d = el('div', 'cm tool'); const lines = m.t.split('\n');
    d.append(el('span', 'tn', '⚙ ' + m.n), el('span', 'tx', ' ' + lines[0])); if (lines.length > 1) d.title = m.t;
    return d;
  }
  if (m.r === 'result' || m.r === 'summary') {
    const d = el('details', 'cm ' + (m.r === 'summary' ? 'sum' : 'res') + (m.e ? ' err' : ''));
    const first = (m.t.split('\n').find(l => l.trim()) || T('(vide)', '(empty)')).trim();
    d.append(el('summary', null, (m.r === 'summary' ? T('📋 Résumé de compactage — ', '📋 Compaction summary — ') : (m.e ? '✗ ' : '↳ ')) + (first.length > 160 ? first.slice(0, 160) + '…' : first)), el('pre', null, m.t));
    return d;
  }
  const og = convOrigin(m, conv ? conv.phase : null), when = m.at ? ' · ' + convWhen(m.at) : '';
  if (og.cls === 'task') {     // une ligne repliée, comme un résultat d'outil : le détail brut reste à un clic
    const d = el('details', 'cm res task' + (og.err ? ' err' : ''));
    d.append(el('summary', null, og.who + when + ' — ' + (og.text.length > 160 ? og.text.slice(0, 160) + '…' : og.text)), el('pre', null, m.t));
    return d;
  }
  const d = el('div', 'cm ' + m.r + (og.cls ? ' ' + og.cls : ''));
  if (og.relay) { relayDraw(d, og, when, m.t); return d; }
  if (og.ses) { sesDraw(d, og, when, m.t); return d; }
  const sess = conv && { sessionId: conv.id, machine: conv.machine }, tx = og.text != null ? og.text : m.t;
  d.append(el('div', 'who', og.who + when), m.r === 'assistant' ? withFiles(sess, m.t, () => { mdTopicSrc = convTopicSrc(); try { return mdRender(m); } finally { mdTopicSrc = null; } }) : withFiles(sess, tx, () => attachText(tx)));
  const imgs = convImages(og.text != null ? og.text : m.t); if (imgs) d.append(imgs);
  return d;
}
// Carte d'un message relayé : qui écrit en titre, le message auquel il répond, chaque message lisible, et la consigne
// ajoutée pour Claude repliée (le texte brut, balises de collage comprises, reste à un clic).
function relayDraw(d, og, when, raw) {
  const r = og.relay;
  d.append(el('div', 'who', og.who + when));
  if (r.ctx) d.append(el('div', 'rctx', '↪ ' + r.ctx));
  for (const g of r.msgs) {
    const b = el('div', 'rmsg' + (g.mark ? ' mark' : '') + (g.own ? ' own' : ''));
    if (g.from || g.at) b.append(el('div', 'rfrom', (g.mark ? '➤ ' : '') + [g.from, g.at].filter(Boolean).join(' · ')));
    b.append(el('div', 'tx', g.text));
    if (g.files) b.append(el('div', 'rfiles', '📎 ' + g.files));
    d.append(b);
  }
  const imgs = convImages(r.msgs.map(g => g.text).join(' ')); if (imgs) d.append(imgs);
  if (r.rest) { const k = el('details', 'rrest'); k.append(el('summary', null, T('Consigne transmise à Claude', 'Instructions passed to Claude')), el('pre', null, r.rest)); d.append(k); }
  const k = el('details', 'rrest'); k.append(el('summary', null, T('Texte brut', 'Raw text')), el('pre', null, raw)); d.append(k);
}
// Carte d'un message venu d'une autre session : la session qui écrit en titre (un clic l'affiche quand la page la
// connaît), son texte sans les balises de collage, une énumération en liste ; le texte brut reste à un clic.
function sesDraw(d, og, when, raw) {
  const s = og.ses, w = el('div', 'who'), from = s.id ? allItems().find(it => it.sessionId && it.sessionId.startsWith(s.id)) : null;
  if (from) {
    const a = el('a', null, og.who); a.href = routeUrl({ sel: from.key }); a.title = T('Afficher cette session', 'Show this session') + ' (' + s.id + ')';
    a.onclick = e => { e.preventDefault(); select(from.key, true); }; w.append(a);
  } else { w.append(og.who); if (s.id) w.title = 'Session ' + s.id + T(' : introuvable dans la liste', ': not in the list'); }
  w.append(when); d.append(w, el('div', 'sctx', T('↪ écrit par une autre session, pas par toi', '↪ written by another session, not by you')));
  const sess = conv && { sessionId: conv.id, machine: conv.machine };
  let ol = null;
  for (const p of s.parts) {
    const tx = withFiles(sess, s.text, () => attachText(p.text));
    if (!p.n) { ol = null; d.append(tx); continue; }
    if (!ol) { ol = el('ol', 'slist'); d.append(ol); }
    const li = el('li'); li.value = p.n; li.append(tx); ol.append(li);
  }
  const imgs = convImages(s.text); if (imgs) d.append(imgs);
  const k = el('details', 'rrest'); k.append(el('summary', null, T('Texte brut', 'Raw text')), el('pre', null, raw)); d.append(k);
}
function drawConv(toBottom, keepTop) {
  const list = $('convlist'), c = conv; if (!list || !c) return;
  if (String(getSelection()) && list.contains(getSelection().anchorNode) && !toBottom && !keepTop) return;   // ne pas casser une sélection en cours
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60, oldH = list.scrollHeight, oldTop = list.scrollTop;
  const tools = convTools(), shown = c.items.filter(m => tools || (m.r !== 'tool' && m.r !== 'result'));
  const frag = document.createDocumentFragment();
  if (c.more) { const b = el('button', 'quick older', T('↑ charger plus ancien', '↑ load older')); b.onclick = () => { const it = byKey(c.key); if (it) loadConv(it, 'older'); }; frag.append(b); }
  else if (c.end != null) frag.append(el('div', 'meta convtop', T('— début de la conversation —', '— start of the conversation —')));
  if (c.err) frag.append(el('div', 'empty', c.err));
  else if (c.end != null && !shown.length) frag.append(el('div', 'empty', c.more ? T('Rien à afficher dans ce dernier morceau du transcript : charge plus ancien.', 'Nothing to show in this last part of the transcript: load older.') : T('Aucun message.', 'No message.')));
  // data-ci : rang du message dans la conversation chargée, pour que le sommaire des prompts y fasse défiler.
  c.items.forEach((m, i) => { if (!tools && (m.r === 'tool' || m.r === 'result')) return; const e = convItem(m); if (m.r === 'user') e.dataset.ci = i; frag.append(e); });
  list.replaceChildren(frag);
  const st = $('convstat'); if (st) st.textContent = c.end == null ? '' : plural(shown.length, 'message', 'messages') + (c.more ? T(' · transcript lu depuis ' + Math.round((c.end - c.start) / 1024).toLocaleString(LOCALE) + ' Ko de la fin', ' · transcript read from the last ' + Math.round((c.end - c.start) / 1024).toLocaleString(LOCALE) + ' KB') : T(' · conversation entière', ' · whole conversation'));
  if (toBottom || (atBottom && !keepTop)) list.scrollTop = list.scrollHeight;
  else if (keepTop) list.scrollTop = oldTop + (list.scrollHeight - oldH);
  const cur = byKey(c.key); if (cur) renderPromptsOnly(cur);
  outlineMark();
}
function refreshConv() {
  const it = pickRun(selected && byKey(selected)), w = $('conv');
  if (it && w && !w.hidden && (isLive(it) || (it.kind === 'run' && (it.run.running || it.resumed)) || (it.kind === 'pass' && it.running)) && conv && conv.key === it.key && conv.id === it.sessionId && conv.end != null) loadConv(it, 'more');
}

// Plusieurs lectures peuvent se croiser (après une touche, dialogue ouvert, tour de 2 s) : une réponse plus ancienne que
// celle déjà affichée est ignorée.
let screenSeq = 0, screenShown = 0;
async function refreshScreen() {
  const it = selected && byKey(selected); const pre = $('screen');
  if (!isLive(it) || !pre) return;
  const seq = ++screenSeq;
  try {
    const r = await (await fetch(sx(it, '/api/screen?pid=' + it.pid), { cache:'no-store' })).json();
    if (selected !== it.key || seq < screenShown) return;
    screenShown = seq;
    const text = r.text == null ? T('(écran illisible : la session n\'est pas dans une console accessible)', '(screen unreadable: the session is not in an accessible console)') : r.text;
    if (text !== lastScreen && !String(getSelection())) { lastScreen = text; drawScreen(pre, text); }
    renderDialog(it, r.text || '', r.draft, r.parked || null, r.asked || null);
    if (keying) lockDialog();
    renderSuggest(it, r.suggestion || null);
  } catch {}
}
// DIALOGUE OUVERT dans le détail (dialogue, menu, invite occupée — pas les questions mises de côté, qui ne sont plus à
// l'écran) : l'écran est relu toutes les 500 ms au lieu de 2 s, pour suivre ce qui s'y passe. Jamais deux lectures à la
// fois : une lecture lente (autre poste) espace d'elle-même les suivantes.
function dialogLive(sig) { return !!sig && !sig.startsWith('parked:'); }
let dialogPoll = false;
setInterval(async () => {
  const box = $('dialog');
  if (dialogPoll || !box || !box.firstChild || !dialogLive(lastDialogSig) || document.visibilityState === 'hidden' || link.down) return;
  dialogPoll = true; try { await refreshScreen(); } finally { dialogPoll = false; }
}, 500);

async function loadClosed() { try { closedData = await (await fetch('/api/closed', { cache:'no-store' })).json(); if (data) { renderList(); renderDetail(); } } catch {} }
// ───── Lien avec le serveur : coupure, reconnexion, redémarrage ─────
// Le serveur annonce dans /api/state l'identifiant de SON démarrage (boot) et l'empreinte des fichiers de la page
// (page). Coupure ⇒ bandeau « reconnexion en cours », actions suspendues, la lecture continue toutes les 2 s.
// Retour ⇒ démarrage différent : resynchronisation complète ; page différente : rechargement (différé si une
// saisie est en cours, pour ne rien perdre).
// Saisie en cours = un champ rempli qui a le focus, le formulaire de nouvelle session ou d'envoi groupé, ou une pièce
// jointe en attente (non gardée). Un brouillon de réponse seul n'empêche plus le rechargement : il est gardé.
function typing() {
  const a = document.activeElement;
  return !!(newMode || bcMode || Object.values(attachSets).some(l => l.length)
    || (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'search')) && a.value));
}
function drawLink() {
  const b = $('offline'); if (!b) return;
  document.body.classList.toggle('offline', !!link.down);
  if (link.down) {
    const s = Math.round((Date.now() - link.down.since) / 1000);
    b.className = 'down'; b.hidden = false;
    b.replaceChildren(el('b', null, T('⟳ Serveur injoignable — reconnexion en cours…', '⟳ Server unreachable — reconnecting…')),
      el('span', null, T(' depuis ' + (s < 90 ? s + ' s' : Math.round(s / 60) + ' min') + ' · la page reprend seule dès qu’il répond ; les actions sont suspendues', ' for ' + (s < 90 ? s + ' s' : Math.round(s / 60) + ' min') + ' · the page resumes on its own as soon as it answers; actions are paused')
        + (s >= 120 ? T(' · toujours rien : le serveur a-t-il été relancé ?', ' · still nothing: has the server been restarted?') : '') + (link.down.why ? ' (' + link.down.why + ')' : '')));
  } else if (link.reload) {
    const go = el('button', null, T('Recharger', 'Reload'));
    go.onclick = () => location.reload();
    b.className = 'reload'; b.hidden = false;
    b.replaceChildren(el('b', null, T('↻ Serveur redémarré avec une nouvelle version de la page', '↻ Server restarted with a new version of the page')), el('span', null, T(' — rechargement dès la saisie terminée, ou maintenant : ', ' — reloading once you finish typing, or now: ')), go);
  } else b.hidden = true;
}
/** Version en service, à côté du titre : numéro calculé à chaque merge (rang du commit dans main), commit en infobulle. */
function renderVersion(srv) {
  const v = $('ver'); if (!v) return;
  const sha = srv && srv.commit ? String(srv.commit).slice(0, 10) : '', txt = srv && srv.version ? 'v' + srv.version : sha;
  v.hidden = !txt; v.textContent = txt;
  v.title = T('Version en service', 'Running version') + (sha ? ' · commit ' + sha : '');
}
/** Une lecture d'état réussie : compare le démarrage et la page à ceux qu'on connaissait. */
function linkUp(srv) {
  const wasDown = link.down; link.down = null;
  const boot = srv && srv.boot, page = srv && srv.page;
  const restarted = !!(link.boot && boot && boot !== link.boot), newPage = !!(link.page && page && page !== link.page);
  if (!link.boot) { link.boot = boot || null; link.page = page || null; }
  if (newPage || link.reload) {
    link.reload = true;
    if (!typing()) { location.reload(); return true; }
  } else if (restarted || wasDown) {
    link.boot = boot || link.boot;
    tagVocab = null; loadClosed(); loadRuns(); loadAutomations();
    if (REMOTE) whoami();
    say(restarted ? T('serveur redémarré — page resynchronisée', 'server restarted — page resynced') : T('reconnecté au serveur', 'reconnected to the server'));
  }
  drawLink(); return false;
}
function linkDown(why) {
  if (!link.down) { link.down = { since: Date.now(), tries: 0, why: '' }; console.log('[sessions] serveur injoignable :', why); }
  link.down.tries++; link.down.why = why; drawLink();
}
// Seul l'échec de la LECTURE d'état dit « serveur injoignable ». Une exception du rendu qui suit est un bug de la
// page : elle est journalisée et signalée comme telle — confondue avec une coupure, elle affichait le bandeau rouge
// à chaque passe alors que le serveur répondait.
async function tick() {
  const live = $('live'); ticking = true;
  let srv;
  try {
    const r = await fetch('/api/state', { cache:'no-store', signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error('réponse ' + r.status);
    srv = await r.json();
  } catch (e) {
    linkDown(e && e.name === 'TimeoutError' ? T('pas de réponse en 25 s', 'no answer within 25 s') : e && /^réponse /.test(e.message) ? e.message : '');
    live.className = 'down'; live.textContent = T('reconnexion…', 'reconnecting…');
    ticking = false; return;
  }
  try {
    data = srv; skew = data.now ? Date.now() - data.now : 0; adoptPostLanguage(data.ui && data.ui.language); cfgErr(data.configError, data.configWarnings, data.configErrorKept, data.configRestart); favs = new Set(data.favs || []); hiddenSet = new Set(data.hidden || []); $('launchbtn').hidden = launcherOff(); $('deploybtn').hidden = deploysOff(); $('hostsbtn').hidden = hostsOff(); if (deployMode && deploysOff()) closeDeploys(); chatsBadge();
    if (linkUp(data.server)) return;
    followClose(); followRunOpen(); soundTick(); accountTick();
    renderList(); renderDetail(); refreshScreen(); refreshConv(); try { renderQuota(); } catch (e) { console.log('[sessions] quota :', e); } try { renderVitals(); } catch (e) { console.log('[sessions] signes vitaux :', e); } try { renderSignals(); } catch (e) { console.log('[sessions] signaux :', e); } try { renderStatus(); } catch (e) { console.log('[sessions] ligne d’état :', e); } try { applyRail(); } catch (e) { console.log('[sessions] colonne réduite :', e); }
    renderRelay(data.server && data.server.relay); renderVersion(data.server);
    if (pendingRoute) { const r = pendingRoute; pendingRoute = null; applyRoute(r); }      // ?view= : écran d'arrivée, une fois l'état connu
    if (pendingRun && runData) { const hd = pendingRun; pendingRun = null; openRun(hd); }   // ?run= : runs arrivés avant l'état
    if (!deployAsked && !deploysOff()) loadDeploys();
    if (!gestAsked && !gesturesOff()) loadGestures();
    if (!autoAsked && !automationsOff()) loadAutomations();                               // module annoncé par l'état : première lecture
    live.className = ''; if (!notice) live.textContent = T('à jour · ', 'up to date · ') + new Date().toLocaleTimeString(LOCALE);
  } catch (e) {
    console.error('[sessions] erreur de rendu :', e);
    live.className = 'down'; live.textContent = T('erreur d’affichage (console) · ', 'display error (console) · ') + (e && e.message || e);
  } finally { ticking = false; }
}

function move(delta) {
  if (!flat.length) return;
  const i = flat.indexOf(selected);
  select(flat[Math.max(0, Math.min(flat.length - 1, i < 0 ? (delta > 0 ? 0 : flat.length - 1) : i + delta))], true);
}
// Vrai si l'élément reçoit la frappe : zone de texte, champ de saisie, liste, contenu éditable. Les raccourcis à une
// lettre ne doivent jamais s'y déclencher (cases à cocher, boutons et radios ne comptent pas).
function typingField(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  return tag === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'image'].includes((el.type || 'text').toLowerCase());
}
document.addEventListener('keydown', e => {
  // Ctrl+K : la palette, de partout sauf d'un champ de saisie (Ctrl+K y efface la fin de la ligne) ; la recherche compte comme « partout ».
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && (!typingField(document.activeElement) || document.activeElement === $('q'))) { e.preventDefault(); openPalette(); return; }
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#newform')) {   // dans le formulaire : Ctrl+Entrée / Échap seulement
    if (e.key === 'Escape') { e.preventDefault(); closeNew(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); launchNew(); }
    else if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); saveDraft(); }
    return;
  }
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#bcform')) {    // message groupé : Ctrl+Entrée / Échap seulement
    if (e.key === 'Escape') { e.preventDefault(); closeBc(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendBc(); }
    return;
  }
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.cpick')) {   // choix de la session d'un fil : Entrée / Échap seulement
    if (e.key === 'Escape') { e.preventDefault(); chatPickClose(); renderChats(); }
    else if (e.key === 'Enter' && document.activeElement.tagName === 'INPUT' && document.activeElement.type === 'text') { e.preventDefault(); const s = document.activeElement.closest('.cpick').querySelector('select'); chatLink(chatPicking, 'attach', s.value); }
    return;
  }
  if (chatTyping()) {                                                              // réponse à une conversation Teams : Ctrl+Entrée / Échap seulement
    const id = document.activeElement.closest('.creply').dataset.chat;
    if (e.key === 'Escape') { e.preventDefault(); chatReplying.delete(id); renderChats(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); chatSend(id); }
    return;
  }
  if (document.activeElement && document.activeElement.id === 'sendtext') {       // dans la zone de réponse : rien d'autre que Entrée / Échap
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } else if (e.key === 'Escape') document.activeElement.blur();
    else if (e.key === 'Tab' && !e.shiftKey && !document.activeElement.value && suggestion && suggestKey === selected) { if (fillSuggestion()) e.preventDefault(); }
    return;
  }
  if (document.activeElement && document.activeElement.id === 'dlgother') return;   // réponse libre : gérée par son champ
  const inSearch = document.activeElement === $('q');
  if (!inSearch && typingField(document.activeElement)) { if (e.key === 'Escape') document.activeElement.blur(); return; }   // toute autre saisie : aucun raccourci
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!inSearch && dialogPadKey(e)) return;   // menu ouvert dans le terminal : flèches, Entrée, Espace, ⌫ pour lui
  if (e.key === 'Escape' && railPeek && !$('q').value) { setPeek(false); $('q').blur(); return; }
  if (e.key === 'Escape') { if ($('q').value) { $('q').value = ''; renderList(); scheduleFind(); } else if (inSearch) $('q').blur(); else if (dialogEsc()) e.preventDefault(); else if (selected) leaveDetail(); else if (reviewMode) rvEsc(); else if (mosaicMode) closeMosaic(); else setPane(false); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); return; }
  if (e.key === 'Enter') { let it = selected && flat.includes(selected) && byKey(selected); if (!it && inSearch && flat.length) { select(flat[0], true); it = byKey(flat[0]); } if (it) primary(it); return; }
  if (inSearch) return;
  if (reviewMode && rvKey(e)) return;
  if (e.key === '/') { e.preventDefault(); if (document.body.classList.contains('rail')) setPeek(true); $('q').focus(); $('q').select(); }
  else if (e.key === 'n') { const todo = allItems().filter(it => TODO.includes(it.state)).sort((a, b) => TODO.indexOf(a.state) - TODO.indexOf(b.state) || a.since - b.since);
    if (!todo.length) { say(T('rien à traiter', 'nothing to handle')); return; } const i = todo.findIndex(it => it.key === selected); const it = todo[(i + 1) % todo.length]; select(it.key, true); openTab(it); }
  else if (e.key === 'f') { const it = selected && byKey(selected); if (it && it.kind !== 'run') toggleFav(it); }
  else if (/^[1-9]$/.test(e.key) && $('dialog') && $('dialog').querySelectorAll('button.opt:not(.pk)')[+e.key - 1]) { e.preventDefault(); $('dialog').querySelectorAll('button.opt:not(.pk)')[+e.key - 1].click(); }
  else if (e.key === 'p' && suggestion && suggestKey === selected) { if (fillSuggestion()) e.preventDefault(); }
  else if (e.key === 'r') { const i = $('sendtext'); if (i && !i.disabled) { e.preventDefault(); i.focus(); } }
  else if (e.key === 'c') { const it = selected && byKey(selected); if (it) copyCmd(it); }
  else if (e.key === 'b') back();
  else if (e.key === 'h') { const it = selected && byKey(selected); if (it && $('screen')) setConvView(convView() === 'conv' ? 'screen' : 'conv'); else if ($('conv')) $('conv').scrollIntoView({ block:'start' }); }
  else if (e.key === 'x') { const it = selected && byKey(selected); if (it && it.kind !== 'run') it.kind === 'closed' ? setHidden([it], !it.hidden) : closeSession(it); }
  else if (e.key === '+') { e.preventDefault(); newMode ? closeNew() : openNew(); }
  else if (e.key === 'd') { const it = selected && byKey(selected); if (it && !it.headless && it.kind !== 'peer') { e.preventDefault(); openNew({ sessionId: it.sessionId, title: it.title, cwd: it.cwd, tags: it.tags }); } }
  else if (e.key === 't') { boardMode ? closeBoard() : openBoard(); }
  else if (e.key === 'g') { mosaicMode ? closeMosaic() : openMosaic(); }
  else if (e.key === 'l') { launchMode ? closeLauncher() : openLauncher(); }
  else if (e.key === 'y') { deployMode ? closeDeploys() : openDeploys(); }
  else if (e.key === 'w') { wtMode ? closeWorktrees() : openWorktrees(); }
  else if (e.key === 'o') { if (hostsMode) closeHosts(); else if (!hostsOff()) openHosts(); }
  else if (e.key === 'v') { const it = selected && byKey(selected); if (reviewMode) closeReview(); else if (it && it.kind === 'open') openReviewFor(it); else say(T('relecture : ouvre d’abord une session', 'review: open a session first')); }
  else if (e.key === 'm') { chatsMode ? closeChats() : openChats(); }
});
// ── Palette « Aller à » (Ctrl+K) ──
// Un seul champ pour sauter à une session (ouverte, d'un autre poste, fermée), à un worktree ou à un écran. La
// recherche « / » filtre la liste ; la palette, elle, mène quelque part et se referme. Numéro de PR, branche, dossier,
// début d'identifiant : tout ce qui nomme une session ou un worktree la trouve.
// palRank est PURE (testée par server/test/palette-page.test.ts) : les entrées { type, label, hay, rest } et la saisie →
// les `max` meilleures. Chaque mot de la saisie doit se trouver dans l'entrée (accents et casse ignorés) ; un mot qui
// commence le libellé pèse plus qu'un mot qui commence un de ses mots, puis qu'un mot trouvé au milieu, puis qu'un mot
// trouvé seulement dans le reste (dossier, identifiant…). À égalité : sessions, écrans, worktrees, fermées, puis l'ordre
// reçu. Sans saisie : les entrées qui ne sont pas « rest » (worktrees et sessions fermées n'apparaissent qu'à la recherche).
function palRank(entries, query, max) {
  const nz = t => String(t == null ? '' : t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const words = nz(query).split(/\s+/).filter(Boolean), order = { session: 0, view: 1, worktree: 2, closed: 3 };
  if (!words.length) return entries.filter(e => !e.rest).slice(0, max);
  const out = [];
  entries.forEach((e, i) => {
    const lab = nz(e.label), hay = lab + ' ' + nz(e.hay); let score = 0;
    for (const w of words) {
      if (!hay.includes(w)) return;
      score += lab.startsWith(w) ? 4 : new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(lab) ? 3 : lab.includes(w) ? 2 : 1;
    }
    out.push({ e, i, score });
  });
  out.sort((a, b) => b.score - a.score || (order[a.e.type] ?? 9) - (order[b.e.type] ?? 9) || a.i - b.i);
  return out.slice(0, max).map(x => x.e);
}
const PAL_MAX = 40, PAL_STATES = ['waiting', 'ask', 'done', 'teams', 'busy', 'shell', 'idle'];
let palOpen = false, palIdx = 0, palShown = [], palWt = null, palWtAt = 0;
function palEntries() {
  const E = [], sub = (...a) => a.filter(Boolean).join(' · ');
  const view = (icon, label, key, go, hay) => E.push({ type: 'view', icon, label, kb: key, sub: '', hay: hay || '', go });
  // Les sessions d'abord, celles qui t'attendent en tête.
  const rank = it => { const i = PAL_STATES.indexOf(it.state); return i < 0 ? PAL_STATES.length : i; };
  for (const it of allItems().filter(it => (it.kind === 'open' || it.kind === 'peer') && !it.headless).sort((a, b) => rank(a) - rank(b))) {
    E.push({ type: 'session', icon: '', dot: it.state, label: label(it), sub: sub(LABEL[it.state] || it.state, it.pr ? 'PR #' + it.pr : '', it.git && it.git.branch, short(it.cwd)),
      hay: [it.name, it.sessionId, it.cwd, it.pr ? '#' + it.pr + ' pr ' + it.pr : '', it.git && it.git.branch, it.machine].filter(Boolean).join(' '), go: () => select(it.key, true) });
  }
  view('＋', T('Nouvelle session', 'New session'), '+', () => openNew(), 'new nouvelle lancer start');
  view('▦', T('Tableau par projet', 'Board by project'), 't', () => openBoard(), 'board tableau kanban');
  view('⊞', T('Mosaïque', 'Mosaic'), 'g', () => openMosaic(), 'mosaic mosaique tuiles tiles');
  view('🌿', T('Worktrees du poste', 'Worktrees on this machine'), 'w', () => openWorktrees(), 'worktrees git');
  if (!hostsOff()) view('🖧', T('Postes', 'Machines'), 'o', () => openHosts(), 'postes machines peers hosts ordinateurs computers');
  if (!launcherOff()) view('🤖', T('Lanceur', 'Launcher'), 'l', () => openLauncher(), 'launcher lanceur demandes requests runs');
  if (!deploysOff()) view('🚀', T('Déploiements', 'Deployments'), 'y', () => openDeploys(), 'deployments deploiements production');
  if (!chatsOff()) view('💬', T('Conversations Teams', 'Teams conversations'), 'm', () => openChats(), 'teams chats conversations');
  view('✉', T('Message à plusieurs sessions', 'Message to several sessions'), '', () => openBc(), 'message groupe broadcast several plusieurs');
  view('🔔', T('Notifications récentes', 'Recent notifications'), '', () => $('bell').click(), 'notifications recentes recent cloche bell accueil home');
  { const it = selected && byKey(selected); if (it && it.kind === 'open') view('±', T('Relire le diff de la session ouverte', 'Review the diff of the open session'), 'v', () => openReviewFor(it), 'review relecture diff'); }
  if (!REMOTE) view('⚙', T('Configuration du poste', 'Configuration of this machine'), '', () => { void openCfg(); }, 'config configuration reglages settings');
  for (const r of (palWt && palWt.repos) || []) for (const w of r.worktrees || []) {
    if (w.main) continue;
    const s = (w.sessions || [])[0], name = w.branch || short(w.path) || w.path;
    E.push({ type: 'worktree', icon: '🌿', rest: true, label: name, sub: sub(r.name, WT_LABEL()[w.state] || w.state, w.pr ? 'PR #' + w.pr.number : '', s ? '→ ' + (s.title || s.sessionId.slice(0, 8)) : ''),
      hay: [w.path, r.name, w.pr ? '#' + w.pr.number + ' pr ' + w.pr.number : '', s && s.title].filter(Boolean).join(' '),
      go: () => { if (s && byKey(s.sessionId)) select(s.sessionId, true); else if (w.prunable === null) openReview(w.path, { view: 'worktrees' }); else openWorktrees(); } });
  }
  for (const it of allItems()) {
    if (it.kind !== 'closed' || it.hidden) continue;
    E.push({ type: 'closed', icon: '', dot: 'closed', rest: true, label: label(it), sub: sub(T('fermée', 'closed'), it.pr ? 'PR #' + it.pr : '', short(it.cwd)),
      hay: [it.name, it.sessionId, it.cwd, it.pr ? '#' + it.pr + ' pr ' + it.pr : ''].filter(Boolean).join(' '), go: () => select(it.key, true) });
  }
  return E;
}
function palRender() {
  const box = $('pallist'); if (!box) return;
  palShown = palRank(palEntries(), $('palq').value, PAL_MAX); palIdx = Math.min(palIdx, Math.max(0, palShown.length - 1));
  box.replaceChildren();
  if (!palShown.length) { box.append(el('div', 'palnone', T('rien de ce nom', 'nothing by that name'))); return; }
  palShown.forEach((e, i) => {
    const b = el('button', 'palrow' + (i === palIdx ? ' on' : '')); b.type = 'button'; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(i === palIdx));
    const ic = el('span', 'palic' + (e.dot ? ' paldot ' + e.dot : ''), e.dot ? '' : e.icon), tx = el('span', 'paltx');
    tx.append(el('span', 'pallb', e.label)); if (e.sub) tx.append(el('span', 'palsub', e.sub));
    b.append(ic, tx); if (e.kb) b.append(el('span', 'kb', e.kb));
    b.onmousemove = () => { if (palIdx !== i) { palIdx = i; palRender(); } };
    b.onclick = () => palGo(i);
    box.append(b);
  });
  const on = box.querySelector('.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
}
function palGo(i) { const e = palShown[i]; if (!e) return; closePalette(); e.go(); }
function closePalette() { palOpen = false; const p = $('pal'); if (p) p.remove(); }
function openPalette() {
  if (palOpen) { closePalette(); return; }
  palOpen = true; palIdx = 0;
  const back = el('div'), card = el('div', 'palcard'), q = el('input'), list = el('div');
  back.id = 'pal'; q.id = 'palq'; list.id = 'pallist'; list.setAttribute('role', 'listbox');
  q.type = 'text'; q.autocomplete = 'off'; q.spellcheck = false; q.setAttribute('aria-label', T('Aller à', 'Go to'));
  q.placeholder = T('Aller à… une session, une PR, un worktree, un écran', 'Go to… a session, a PR, a worktree, a screen');
  q.oninput = () => { palIdx = 0; palRender(); };
  q.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); closePalette(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = palShown.length; if (n) { palIdx = (palIdx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; palRender(); } }
    else if (e.key === 'Enter') { e.preventDefault(); palGo(palIdx); }
  };
  back.onmousedown = e => { if (e.target === back) closePalette(); };
  card.append(q, list, el('div', 'palhint', T('↑ ↓ choisir · Entrée ouvrir · Échap fermer', '↑ ↓ choose · Enter open · Esc close')));
  back.append(card); document.body.append(back); palRender(); q.focus();
  // Les worktrees ne sont lus par la page que dans leur écran : la palette les demande à l'ouverture (une fois par minute).
  if (!palWt || Date.now() - palWtAt > 60000) fetch('/api/worktrees', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => { if (j && !j.off) { palWt = j; palWtAt = Date.now(); if (palOpen) palRender(); } }).catch(() => undefined);
}
// ── Copie à la sélection (comme le terminal de Claude Code) ──
// Relâcher la souris sur une sélection non vide la copie dans le presse-papier : écran du terminal, conversation,
// derniers prompts, n'importe quel texte de la page. Pas dans un champ de saisie (on y sélectionne pour corriger).
// Les lignes de l'écran du terminal sont complétées d'espaces jusqu'à la largeur de la console : on les retire.
function selectionToCopy(text) {
  const t = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+$/gm, '');
  return t.trim() ? t.replace(/^\n+|\n+$/g, '') : '';
}
document.addEventListener('mouseup', e => {
  if (e.button !== 0) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(button|checkbox|radio)$/.test(a.type)))) return;
  setTimeout(() => {                                       // après le double/triple-clic : la sélection est alors complète
    const sel = getSelection(), text = sel && !sel.isCollapsed ? selectionToCopy(sel.toString()) : '';
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => say(T('copié : ' + plural(text.split('\n').length, 'ligne', 'lignes') + ' · ' + text.length.toLocaleString(LOCALE) + ' caractères', 'copied: ' + plural(text.split('\n').length, 'line', 'lines') + ' · ' + text.length.toLocaleString(LOCALE) + ' characters')), () => say(T('copie refusée par le navigateur', 'copy refused by the browser')));
  }, 0);
});
$('q').addEventListener('input', () => { renderList(); scheduleFind(); });
qAttach();
$('bell').onclick = () => { localStorage.setItem('cc.notifSeen', String(Date.now())); select(null); setPane(true); $('main').scrollTop = 0; };
$('mback').onclick = () => { if (selected) leaveDetail(); else if (reviewMode) closeReview(); else if (mosaicMode) closeMosaic(); else if (launchMode) closeLauncher(); else if (deployMode) closeDeploys(); else if (wtMode) closeWorktrees(); else if (hostsMode) closeHosts(); else if (chatsMode) closeChats(); else if (boardMode) closeBoard(); else if (newMode) closeNew(); else if (bcMode) closeBc(); else setPane(false); };
$('mfind').onclick = () => setPane(true);
$('newbtn').onclick = () => newMode ? closeNew() : openNew();
$('cfgbtn').hidden = REMOTE; $('cfgbtn').onclick = () => { void openCfg(); };
$('cfgcheck').onclick = () => { void cfgSend('check'); }; $('cfgsave').onclick = () => { void cfgSend('save'); }; $('cfgclose').onclick = () => $('cfgdlg').close();
$('bcbtn').onclick = () => bcMode ? closeBc() : openBc();
$('boardbtn').onclick = () => boardMode ? closeBoard() : openBoard();
$('mosbtn').onclick = e => e.shiftKey ? mosaicPopup() : mosaicMode ? closeMosaic() : openMosaic();
$('launchbtn').onclick = () => launchMode ? closeLauncher() : openLauncher();
$('deploybtn').onclick = () => deployMode ? closeDeploys() : openDeploys();
$('wtbtn').onclick = () => wtMode ? closeWorktrees() : openWorktrees();
$('hostsbtn').onclick = () => hostsMode ? closeHosts() : openHosts();
$('palbtn').onclick = () => openPalette();
$('chatsbtn').onclick = () => chatsMode ? closeChats() : openChats();
$('favonly').onclick = () => { favOnly = !favOnly; localStorage.setItem('cc.favonly', favOnly ? '1' : '0'); renderList(); };
$('sortbtn').onclick = () => { sortMode = sortMode === 'created' ? 'activity' : 'created'; localStorage.setItem('cc.sort', sortMode); say(sortMode === 'created' ? T('tri par date de création', 'sorted by creation date') : T('tri par dernière activité', 'sorted by last activity')); renderList(); };
// Largeur de la barre latérale : glisser son bord droit, double-clic pour revenir à 360 px ; retenue d'une visite à l'autre.
(() => {
  const app = $('app'), rz = $('resizer');
  const clamp = w => Math.round(Math.max(220, Math.min(w, Math.max(220, zpx(innerWidth) - 320))));
  const apply = w => { if (w) app.style.setProperty('--sidew', clamp(w) + 'px'); else app.style.removeProperty('--sidew'); };
  apply(+localStorage.getItem('cc.sidew') || 0);
  rz.addEventListener('pointerdown', e => {
    e.preventDefault(); rz.setPointerCapture(e.pointerId); rz.classList.add('drag'); document.body.classList.add('resizing');
    const move = ev => apply(zpx(ev.clientX));
    const up = () => {
      rz.removeEventListener('pointermove', move); rz.removeEventListener('pointerup', up); rz.removeEventListener('pointercancel', up);
      rz.classList.remove('drag'); document.body.classList.remove('resizing');
      localStorage.setItem('cc.sidew', String(parseInt(getComputedStyle(app).getPropertyValue('--sidew')) || 0));
    };
    rz.addEventListener('pointermove', move); rz.addEventListener('pointerup', up); rz.addEventListener('pointercancel', up);
  });
  rz.addEventListener('dblclick', () => { apply(0); localStorage.removeItem('cc.sidew'); });
  addEventListener('resize', () => { const w = +localStorage.getItem('cc.sidew'); if (w) apply(w); });
})();
{ const r = routeParse(location.search);                                          // adresse d'arrivée (lien, F5, notification)
  if (r.view) pendingRoute = r;                                                   // un écran se dessine sur l'état (modules, liste) : au 1er tick
  else if (selected && r.sel) setPane(true); }                                    // lien direct : on arrive sur la session
tick(); loadClosed(); loadRuns(); setInterval(() => { if (!ticking) tick(); else if (link.down) drawLink(); }, 2000); setInterval(loadClosed, 30000); runTimer = setInterval(loadRuns, 30000); setInterval(loadAutomations, 30000); setInterval(loadDeploys, 30000);
setInterval(() => { for (const m of document.querySelectorAll('.spinm[data-since]')) m.textContent = spinMeta(m); }, 1000);   // chrono « au travail »
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (!ticking) tick(); loadRuns(); loadAutomations(); loadDeploys(); loadGestures(); } });
setInterval(loadGestures, 60000);
