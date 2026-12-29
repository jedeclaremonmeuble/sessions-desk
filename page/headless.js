// HEADLESS — la partie de la page propre au module « headless » : les tâches sans terminal lancées à la demande — le mode « Sans terminal » du formulaire « Nouvelle session », l'écran « Sans terminal » (qui liste aussi les passes des automatisations et les runs du lanceur), le détail d'une tâche et la case de la ligne des signaux. Chargé après le cœur (app.js)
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
// AUTRES POSTES. Chaque poste tient ses tâches ; la page de n'importe lequel les montre toutes, et en lance sur chacun.
// Un poste qui a le module le dit dans son état (`host.headless`, serveur : peers.ts) ; ses types et ses tâches sont lus
// par le relais (/api/peer/<poste>/headless), et tout geste sur une tâche s'adresse au poste qui la porte (htHostOf,
// htApi). Ce script est donc servi dès que le poste a des pairs, module éteint ici compris : on lance alors chez un
// autre. Chaque poste est lu à part : un poste lent ne retarde pas les tâches des autres ; un poste qui ne répond plus
// garde son dernier relevé lu par cette page, dit comme tel, et sort des compteurs.
//
// L'ÉCRAN UNIQUE. L'écran liste TOUT ce qui tourne en `claude -p` sur les postes : les tâches à la demande, et, quand
// leur module est allumé, les passes des automatisations (module « automations ») et les runs du lanceur (module
// « launcher »). Ces deux origines ne sont pas relues ici : leurs lignes sont tirées de ce que leurs écrans chargent
// déjà (`autoData`, `runGroup()` — htPassRows, htRunRows), plus, écran ouvert, les passes d'avant minuit demandées à la
// route des automates sur la fenêtre de l'écran (`automationsSince`). Une telle ligne a la forme d'une tâche (`origin` :
// 'auto' ou 'run' ; une tâche n'en porte pas) : sections, compteurs, filtres et répartition la traitent comme une autre.
// Un clic mène à SON écran (la passe, le run) : ses gestes y restent. Seul geste ajouté ici : arrêter la passe en cours
// d'un automate « prompt » de ce poste (POST /api/automations/stop — jamais relayé : les ordres d'un automate restent
// sur son poste). CE QU'UNE TÂCHE REND se lit sur sa ligne et dans son détail : ses liens, chacun montré selon ce qu'il
// est (htLinkKind : pull request, ticket, page, fichier de son dossier, lien simple avec son hôte) ; son compte rendu, en
// entier (`report.md`) ; un texte à copier (`draft.txt`, « Copier » : rien n'est envoyé) ; et, module « launcher »
// allumé, où en est chez le lanceur le ticket qu'elle a créé ou cité (htTicketAt), d'après les runs que l'écran du
// lanceur tient déjà. « À toi » ne crée aucune seconde notion de « vu » : une passe y va quand son automate la tient pour
// « à regarder » (échec plus récent que son « vu », alerte de sa dernière passe), un run quand sa demande t'attend sur
// l'écran du lanceur ; sinon l'une et l'autre vont dans « Terminées », leur échec visible.
//
// RÉPONDRE. Une tâche qui bute en posant une question l'affiche en clair, sur sa ligne (« À toi ») et dans son détail,
// avec un champ : la réponse part au poste de la tâche (POST /api/headless/answer), qui relance SA session sans
// terminal — la ligne repasse « En cours », et rebute peut-être sur une autre question. C'est le serveur de la tâche qui
// dit si l'on peut répondre, et sinon pourquoi (`answer` : il ne lance pas, type retiré, trop de tours) ; la page ajoute
// ce qu'elle seule sait (poste qui ne répond plus, lecture seule, poste d'une version sans réponse) : htAnswer. Sans
// réponse possible, pas de champ : la raison est dite, et « Reprendre dans un terminal » reste. Une réponse en cours de
// saisie survit aux redessins (htDrafts) ; l'écran ne se redessine pas sous un champ où l'on tape (htTyping).
//
// ENCHAÎNER. Une tâche finie se poursuit comme une session interactive : son détail porte un champ, et ce qu'on y écrit
// relance SA session sans terminal, par la même route que la réponse (htFollow, htAnswerBox). C'est son serveur qui le
// permet (`follow`) ; un poste d'une version d'avant ne le dit pas, rien n'y est alors proposé. Sur sa ligne, un bouton
// « Enchaîner » ouvre le détail, le champ prêt.
//
// PLUSIEURS D'UN COUP, ET PLUS TARD. Le formulaire porte une case « Une tâche par ligne » (chaque ligne non vide de la
// consigne devient une tâche : htLines, vingt au plus) et un choix « Quand » (maintenant, ou une date et une heure dans
// les sept jours : htWhenRead). Les deux se combinent, et partent en UNE demande (`texts`, `at`) : c'est le serveur du
// poste qui contrôle tout avant que rien ne parte. Ils ne sont proposés que sur un poste qui dit les connaître
// (`later` dans sa vue) : un poste d'une version d'avant lancerait tout de suite une tâche qu'on voulait différer. Une
// tâche programmée (`scheduled`) attend dans la section « Programmées », entre « En cours » et « Terminées », avec son
// heure, « Annuler » et, dans son détail, « Lancer maintenant » ; elle ne compte ni « en cours » ni « à toi ». Annulée
// (`cancelled`), elle se lit dans « Terminées » ; si elle n'a pas pu partir (type retiré, heure dépassée de plus de six
// heures), elle va dans « À toi » avec la raison, comme tout lancement impossible.
let htMode = false, htData = null, htAsked = false;   // htData : les tâches de tous les postes, une fois le premier tour de lecture fini
let htHours = 48;         // fenêtre des « Terminées », en heures : « Voir plus » l'agrandit (30 jours au plus)
let htAt = 0;
let htOwn = null;         // la vue de ce poste (/api/headless) au dernier relevé ; null : module éteint ici, ou pas encore lue
const htFar = {};         // autres postes : nom → { view, at, down, shift } — shift : ce qu'il faut ajouter à ses dates pour l'horloge d'ici
const htNo = new Set();   // postes qui annoncent le module et dont la liste n'existe pas (404) : pas proposés, sans erreur
const htBusy = new Set(); // postes dont la lecture est en route ('' : celui-ci)
let htAll = null;         // les tâches de tous les postes déjà lus (htMerge) ; null tant qu'aucun n'a répondu
let htPick = null;        // filtre par poste de l'écran : null = tous, '' = celui-ci, sinon le nom d'un poste
let htOrigin = null;      // filtre par origine de l'écran : null = toutes, 'task' (à la demande), 'auto' (automatisations), 'run' (lanceur)
let htWide = null;        // automates relus sur la fenêtre de l'écran (passes d'avant minuit) ; null : pas lus
let htWideAt = 0, htWideHours = 0;
const htHere = () => !!(data && data.modules && data.modules.headless);
const htHosts = () => ((data && data.peers) || []).filter(p => p && p.name && ((p.ok && p.host && p.host.headless) || htFar[p.name]));
const headlessOff = () => !htHere() && !htHosts().length;
const htApi = (host, path) => sx(host ? { machine: host } : null, path);
const htHostOf = t => (t && t.machine) || '';
// La vue d'un poste (types, refusés, s'il lance) : la sienne, lue chez lui.
const htViewOf = host => (host ? (htFar[host] && htFar[host].view) || null : htOwn);
const htChoices = () => htHostChoices(htHere(), data && data.peers, [...htNo], htForm ? htForm.host : '');
const htOffered = host => htChoices().some(c => c.host === (host || '') && c.offered);
// Le premier poste où une tâche peut partir : celui-ci s'il a le module, sinon un autre ; null : aucun.
const htFirst = () => { const c = htChoices().find(c => c.offered); return c ? c.host : null; };

// ── Fonctions PURES (testées par server/test/headless-page.test.ts) ──────────────────────────────────────────────────
// htSection : la section d'une tâche. « À toi » (mine) : elle bute, sa fin est à lire, ou elle a échoué (échec,
// lancement impossible, délai dépassé, interrompue), tant qu'elle n'a pas été marquée « vue ».
function htSection(t) {
  if (t.state === 'running') return 'running';
  if (t.state === 'scheduled') return 'scheduled';     // programmée : elle attend son heure, elle ne demande rien
  // Une passe : c'est son écran qui dit si elle t'attend (htPassRows). Un run du lanceur n'entre jamais dans « À toi » :
  // ce que ses demandes attendent se traite sur l'écran du lanceur, et noierait ici les tâches à la demande. Sa ligne
  // garde sa marque « t'attend », dans « Terminées ».
  if (t.origin) return t.origin !== 'run' && t.mine ? 'mine' : 'done';
  return ['blocked', 'unread', 'failed', 'nostart', 'timeout', 'interrupted'].includes(t.state) && !t.seenAt ? 'mine' : 'done';
}
// htSections : les tâches rangées par section. « À toi » et « Terminées » : la fin la plus récente d'abord ; « En
// cours » : la plus ancienne d'abord (celle qui dure se voit) ; « Programmées » : la prochaine à partir d'abord.
function htSections(tasks) {
  const out = { mine: [], running: [], scheduled: [], done: [] };
  for (const t of tasks || []) if (t && t.id) out[htSection(t)].push(t);
  const end = t => t.endedAt || t.startedAt || 0;
  out.mine.sort((a, b) => end(b) - end(a)); out.done.sort((a, b) => end(b) - end(a));
  out.running.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  out.scheduled.sort((a, b) => (a.at || 0) - (b.at || 0) || (a.startedAt || 0) - (b.startedAt || 0));   // même heure : dans l'ordre des lignes saisies
  return out;
}
// htCounts : les compteurs de l'en-tête et de la case des signaux. `since` : minuit, heure du navigateur. `failed` :
// parmi « à toi », celles qui ont échoué (rouge). `cost` : la somme des coûts connus des tâches finies depuis `since`,
// null si aucun n'est connu — une tâche en cours n'a pas de coût. `scheduled` : les tâches programmées, comptées à
// part — ni « en cours », ni « à toi » ; une tâche annulée avant son heure n'est pas « finie aujourd'hui ».
function htCounts(tasks, since) {
  const c = { running: 0, mine: 0, failed: 0, today: 0, cost: null, scheduled: 0 };
  for (const t of tasks || []) {
    if (!t || !t.id) continue;
    const s = htSection(t);
    if (s === 'running') { c.running++; continue; }
    if (s === 'scheduled') { c.scheduled++; continue; }
    if (t.state === 'cancelled' && !t.origin) continue;
    if (s === 'mine') { c.mine++; if (t.origin ? t.bad : t.state !== 'blocked' && t.state !== 'unread') c.failed++; }
    if ((t.endedAt || 0) >= since) { c.today++; if (typeof t.costUsd === 'number') c.cost = (c.cost || 0) + t.costUsd; }
  }
  return c;
}
// htCost : le coût affiché d'une tâche. Rien tant qu'elle tourne ; zéro arrondi : « < 0,01 $ ». Un coût lu dans le
// transcript faute de réponse finale (`costFrom`) est dit approché (« ≈ ») : c'est le dernier relevé écrit, la fin peut
// y manquer ; de même quand il n'est que celui des tours d'avant (`turns` : le dernier tour a fini sans coût lisible). Une tâche finie dont le coût ne se lit nulle part (arrêtée, hors délai) le dit : « coût inconnu » — sauf
// si elle n'est jamais partie. Une passe ou un run sans coût ne dit rien : son écran le sait mieux.
function htCost(t, locale) {
  if (!t || t.state === 'running') return '';
  if (typeof t.costUsd !== 'number') return t.origin || !t.state || ['nostart', 'scheduled', 'cancelled'].includes(t.state) ? '' : T('coût inconnu', 'cost unknown');
  const f = v => v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (t.costFrom === 'transcript' || t.costFrom === 'turns' ? '≈ ' : '') + (t.costUsd < 0.005 ? '< ' + f(0.01) + ' $' : f(Math.round(t.costUsd * 100) / 100) + ' $');
}
// htSpan : une durée en secondes, en clair.
function htSpan(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
}
// htLines : « Une tâche par ligne » — les consignes d'une saisie, une par ligne non vide (espaces de bord retirés).
// `max` : le nombre de tâches qu'une demande peut porter. Au-delà, ou sans aucune ligne : `error` dit pourquoi, et
// rien ne part (`lines` reste rendu, pour le compter).
function htLines(text, max) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
  const error = !lines.length ? T('consigne vide', 'empty instruction')
    : max > 0 && lines.length > max ? T(lines.length + ' lignes : ' + max + ' tâches au plus d’un coup — rien n’est lancé', lines.length + ' lines: ' + max + ' tasks at most at once — nothing was started') : '';
  return { lines, error };
}
// htWhenRead : l'heure saisie dans « Quand » (valeur d'un champ date-heure, heure du navigateur : « 2026-12-22T22:00 »),
// en millisecondes. `now` : maintenant ; `maxMs` : jusqu'où on peut programmer. `error` : champ vide ou illisible,
// heure déjà passée (à une minute près : le champ compte en minutes), trop lointaine.
function htWhenRead(value, now, maxMs) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || '').trim());
  const at = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0).getTime() : NaN;
  if (!Number.isFinite(at)) return { at: null, error: T('choisis une date et une heure', 'pick a date and a time') };
  if (at < now - 60000) return { at: null, error: T('cette heure est déjà passée', 'this time is already past') };
  if (maxMs > 0 && at > now + maxMs) return { at: null, error: T('trop loin : ' + Math.round(maxMs / 86400000) + ' jours au plus', 'too far ahead: ' + Math.round(maxMs / 86400000) + ' days at most') };
  return { at, error: '' };
}
// htWhenValue : une heure (ms) en valeur de champ date-heure, heure du navigateur, à la minute.
function htWhenValue(at) {
  const d = new Date(at), p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}
// htWhen : l'heure prévue d'une tâche programmée, en clair — « à 22:00 » le jour même, « demain à 08:00 », sinon
// « le 24/12 à 08:00 ». `now` : maintenant, pour dire le jour.
function htWhen(at, now, locale) {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return '';
  const d = new Date(at), n = new Date(now), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const hm = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }), gap = Math.round((day(d) - day(n)) / 86400000);
  if (gap === 0) return T('à ' + hm, 'at ' + hm);
  if (gap === 1) return T('demain à ' + hm, 'tomorrow at ' + hm);
  const dm = d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
  return T('le ' + dm + ' à ' + hm, dm + ' at ' + hm);
}
// htGoLabel : ce que dit le bouton du formulaire — « Lancer », « Lancer 5 tâches », « Programmer », « Programmer
// 5 tâches ». `n` : le nombre de tâches (lignes, case cochée) ; `later` : une heure est demandée.
function htGoLabel(n, later) {
  const many = n > 1 ? T(' ' + n + ' tâches', ' ' + n + ' tasks') : '';
  return (later ? T('Programmer', 'Schedule') : T('Lancer', 'Launch')) + many;
}
// htStarted : ce que la page dit après un lancement, d'après la réponse du serveur. `r` : `id`, et pour plusieurs
// consignes `ids` (parties) et `failed` (`line`, `error` : celles dont le dossier n'a pas pu s'écrire) ; `when` :
// l'heure prévue en clair, '' pour un lancement immédiat. `one` : l'identifiant de la tâche quand il n'y en a qu'une
// (le lien mène à sa ligne ; sinon à l'écran).
function htStarted(r, when) {
  const ids = Array.isArray(r && r.ids) ? r.ids : r && r.id ? [r.id] : [], failed = Array.isArray(r && r.failed) ? r.failed.filter(x => x && typeof x === 'object') : [];
  const n = ids.length;
  const text = (when ? (n > 1 ? T(n + ' tâches programmées ' + when, n + ' tasks scheduled ' + when) : T('Tâche programmée ' + when, 'Task scheduled ' + when))
      : n > 1 ? T(n + ' tâches lancées', n + ' tasks started') : T('Tâche lancée', 'Task started'))
    + (failed.length ? T(' · ' + failed.length + (failed.length > 1 ? ' pas parties' : ' pas partie') + ' (ligne ' + failed.map(x => x.line).join(', ') + ' : ' + String(failed[0].error || '') + ')',
      ' · ' + failed.length + ' not started (line ' + failed.map(x => x.line).join(', ') + ': ' + String(failed[0].error || '') + ')') : '');
  return { n, text, one: n === 1 ? ids[0] : null, link: n === 1 ? T('voir sa ligne', 'see its row') : T('voir l’écran', 'see the screen') };
}
// htLinks : ce qu'une tâche a créé (`created`) puis ses liens (`links`), prêts à afficher. Une adresse n'est gardée
// que si elle est en http(s), sans identifiants dans l'adresse ; `host` est ce que le survol montre. Ce que la tâche
// lit vient de tiers : une autre adresse (javascript:, file:, data:…) n'est jamais un lien. Un « créé » sans adresse
// sûre reste lisible, en texte (`url` nul) ; un lien sans adresse sûre disparaît. Sans adresse, une entrée peut nommer
// un FICHIER (`file`) : il n'est gardé que s'il figure parmi les fichiers que la tâche a laissés dans son dossier
// (`files`) — un nom seul, jamais un chemin ; la page l'ouvre par la route des fichiers de la tâche.
function htLinks(t) {
  const out = [], seen = new Set(), files = (t && t.files) || [];
  const add = (l, made) => {
    const label = l && typeof l.label === 'string' ? l.label.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    let u = null;
    try { u = l && typeof l.url === 'string' && l.url ? new URL(l.url.trim()) : null; } catch { u = null; }
    const ok = !!u && (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !!u.host;
    const file = !ok && l && typeof l.file === 'string' && !/[\\/:]/.test(l.file) && files.includes(l.file) ? l.file : '';
    if (file) { if (!seen.has('file:' + file)) { seen.add('file:' + file); out.push({ label: label || file, url: null, host: '', made, file }); } return; }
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
// htLinkKind : ce qu'EST un lien rendu par une tâche (une entrée de htLinks), pour le montrer comme tel. `ids` : les
// tickets cités par un texte (module « tickets » du poste ; aucun sans lui). Dans l'ordre : un fichier de son dossier
// (📎) ; une pull request (🔀 dépôt #numéro — les adresses « …/pull/7 », « …/pulls/7 », « …/-/merge_requests/7 »,
// « …/pull-requests/7 », « …/_git/depot/pullrequest/7 ») ; un ticket (🎫 : son adresse en cite un, ou son libellé n'est
// guère que sa référence) ; une page (📄 : un wiki ou un outil de pages, reconnu à son hôte ou à son chemin) ; sinon un
// lien simple (🔗), dont l'hôte se montre à côté du libellé. `text` : ce que le lien affiche ; `tip` : ce qu'il est.
function htLinkKind(l, ids) {
  const label = (l && l.label) || '';
  if (l && l.file) return { type: 'file', icon: '📎', text: label || l.file, host: '', tip: T('Fichier laissé par la tâche dans son dossier : ', 'File the task left in its folder: ') + l.file };
  let u = null;
  try { u = l && l.url ? new URL(l.url) : null; } catch { u = null; }
  if (!u) return { type: 'text', icon: '', text: label, host: '', tip: '' };
  const pr = /^\/(.+?)\/(?:-\/)?(?:pull|pulls|merge_requests|pull-requests|pullrequest)\/(\d+)(?:\/|$)/.exec(u.pathname);
  if (pr) {
    const repo = pr[1].replace(/^.*\/_git\//, '').split('/').filter(Boolean).slice(-2).join('/');
    return { type: 'pr', icon: '🔀', text: repo + ' #' + pr[2], host: u.host, repo, n: Number(pr[2]), tip: T('Pull request ' + pr[2] + ' du dépôt ' + repo, 'Pull request ' + pr[2] + ' of repository ' + repo) };
  }
  const inUrl = ids ? ids(l.url) || [] : [], inLabel = ids ? ids(label) || [] : [];
  if (inUrl.length || (inLabel.length === 1 && label.split(/\s+/).length <= 3)) return { type: 'ticket', icon: '🎫', text: label, host: u.host, id: String(inLabel.length === 1 ? inLabel[0] : inUrl[0]), tip: T('Ticket', 'Ticket') };
  if (/(^|\.)notion\.(so|site)$|(^|\.)docs\.google\.com$|(^|\.)wiki\.|confluence/i.test(u.hostname) || /\/wiki(\/|$)/i.test(u.pathname)) return { type: 'page', icon: '📄', text: label, host: u.host, tip: T('Page', 'Page') };
  return { type: 'link', icon: '🔗', text: label, host: label.includes(u.host) ? '' : u.host, tip: '' };
}
// htLeft : ce qu'une tâche a laissé dans son dossier, par sorte — son compte rendu (`report.md`), un texte à copier
// (`draft.txt`), et ses autres fichiers.
function htLeft(t) {
  const files = ((t && t.files) || []).filter(f => typeof f === 'string');
  return { report: files.includes('report.md'), paste: files.includes('draft.txt'), others: files.filter(f => f !== 'report.md' && f !== 'draft.txt') };
}
// htPill : ce que la pastille d'une section compte — ses lignes, sans celles d'un poste qui ne répond plus (`stale`,
// dites à part) : comme les compteurs de l'en-tête (htLive), qui ne comptent que ce qui se lit encore.
function htPill(rows) {
  const stale = (rows || []).filter(t => t && t.far && t.far.down).length;
  return { n: (rows || []).length - stale, stale };
}
// htTicketAt : où en est, chez le lanceur, le ticket qu'une tâche a créé (`created`, d'abord) ou cité (`links`).
// `runs` : les runs du lanceur en lignes (htRunRows), tels que son écran les tient ; `ids` : les tickets cités par un
// texte. Le premier ticket que le lanceur connaît : son run en cours, sinon son run le plus récent — « en cours »,
// « t'attend », « en échec », « fini », ou « pris » (un run fini sans verdict). null : aucun ticket, lanceur éteint
// (aucun run), ou ticket qu'il ne connaît pas — la ligne ne dit alors rien de plus.
function htTicketAt(t, runs, ids) {
  if (!t || t.origin || !ids || !(runs || []).length) return null;
  const cited = [];
  for (const l of (t.created || []).concat(t.links || [])) for (const id of ids(((l && l.label) || '') + ' ' + ((l && l.url) || '')) || []) if (!cited.includes(String(id))) cited.push(String(id));
  for (const id of cited) {
    const mine = runs.filter(r => r && r.origin === 'run' && String(r.hd) === id);
    if (!mine.length) continue;
    const r = mine.find(x => x.state === 'running') || mine.slice().sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];
    const running = r.state === 'running';
    return { hd: r.hd, dir: r.dir, phase: r.phase || '', look: r.look || 'idle', state: running ? 'running' : r.mine ? 'mine' : r.bad ? 'failed' : r.look === 'done' ? 'done' : 'taken',
      word: running ? T('en cours', 'running') : r.mine ? T('t’attend', 'waits for you') : r.bad ? T('en échec', 'failed') : r.look === 'done' ? T('fini', 'done') : T('pris', 'taken') };
  }
  return null;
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
    stopped:T('arrêtée', 'stopped'), interrupted:T('interrompue', 'interrupted'), timeout:T('délai dépassé', 'timed out'), resumed:T('reprise dans un terminal', 'resumed in a terminal'),
    scheduled:T('programmée', 'scheduled'), cancelled:T('annulée', 'cancelled') };
  const mark = { running:'⏳', done:'✓', blocked:'❓', unread:'📄', failed:'✗', nostart:'⛔', stopped:'■', interrupted:'⚡', timeout:'⏱', resumed:'↻', scheduled:'🕗', cancelled:'⊘' };
  const from = { remote:T('lancée à distance', 'started remotely'), peer:T('lancée d’un autre poste', 'started from another machine'), local:T('lancée par un process du poste', 'started by a process of this machine') };
  const last = r => { const l = String(r || '').split('\n').map(x => x.trim()).filter(Boolean); return l.length ? l[l.length - 1].replace(/[*`#]/g, '').slice(0, 300) : ''; };
  const running = t.state === 'running', s = running ? t.session || null : null;
  const apiError = s && s.apiError ? s.apiError : null;
  const min = Math.round((t.timeoutMs || 0) / 60000);
  // Programmée : rien à dire tant que son heure n'est pas venue ; passée d'une minute, c'est que son poste ne lance pas (éteint, redémarrage prévu).
  const waiting = t.state === 'scheduled';
  const text = waiting ? (typeof t.at === 'number' && now > t.at + 60000 ? T('heure passée : elle part dès que son poste lance', 'time past: it starts as soon as its machine launches') : '')
    : t.state === 'cancelled' ? T('annulée avant son heure', 'cancelled before its time')
    : running ? (t.stopping ? T('arrêt demandé…', 'stop requested…') : s && s.reply ? last(s.reply) : (t.turns || []).length ? (t.turns[t.turns.length - 1].question ? T('reprend avec ta réponse…', 'resumes with your answer…') : T('reprend avec ton message…', 'resumes with your message…')) : T('démarre…', 'starting…'))
    : (t.state === 'blocked' && t.question) || t.summary || t.error || (t.state === 'timeout' && min ? T('arrêtée au bout de ' + min + ' min', 'stopped after ' + min + ' min') : '');
  const kind = t.kind || {};
  return { look: htLook(t), mark: mark[t.state] || '·', word: word[t.state] || String(t.state || ''), kind: (kind.icon ? kind.icon + ' ' : '') + (kind.label || kind.id || ''),
    head: t.head || String(t.text || '').replace(/\s+/g, ' ').slice(0, 160), text, apiError,
    bad: !running && !t.summary && !!t.error || ['failed', 'nostart', 'timeout', 'interrupted'].includes(t.state),
    // En cours : le temps de travail des tours d'avant (`worked`), plus celui du tour en cours — jamais l'attente d'une réponse.
    // Programmée, annulée, ou programmée et jamais partie (type retiré, heure dépassée) : rien n'a tourné, pas de durée.
    span: waiting || t.state === 'cancelled' || (t.state === 'nostart' && t.at) ? '' : htSpan(running ? (t.worked || 0) + (now - (t.turnAt || t.startedAt)) / 1000 : t.seconds), by: from[t.by] || '' };
}
// htAnswer : la question d'une tâche qui bute, et si la page peut y répondre. null : rien à demander (elle ne bute pas,
// n'a pas posé de question, ou c'est une passe ou un run). `write` : la page peut agir. `can` : le champ de réponse
// s'affiche ; sinon `why` dit pourquoi pas, dans l'ordre — son poste ne répond plus ; page en lecture seule ; son poste
// ne sait pas répondre (version d'avant : sa liste ne porte pas `answer`) ; ce que dit son serveur (il ne lance pas,
// type retiré ou refusé, trop de réponses déjà données). `n` : le nombre de réponses déjà données.
function htAnswer(t, write) {
  if (!t || t.origin || t.state !== 'blocked' || typeof t.question !== 'string' || !t.question.trim()) return null;
  const a = t.answer && typeof t.answer === 'object' ? t.answer : null, host = t.machine || '';
  const why = t.far && t.far.down ? T('le poste « ' + host + ' » ne répond plus : rien ne s’y commande tant qu’il ne répond pas', 'machine "' + host + '" no longer answers: nothing can be ordered there until it does')
    : !write ? T('page en lecture seule', 'read-only page')
    : !a ? (host ? T('le poste « ' + host + ' » ne sait pas encore répondre depuis la page (version plus ancienne) : reprends-la dans un terminal', 'machine "' + host + '" cannot answer from the page yet (older version): resume it in a terminal') : T('ce poste ne sait pas encore répondre depuis la page : reprends-la dans un terminal', 'this machine cannot answer from the page yet: resume it in a terminal'))
    : a.can ? '' : String(a.why || T('ce poste ne peut pas relancer cette tâche', 'this machine cannot restart this task'));
  return { question: t.question.trim(), can: !why, why, n: (t.turns || []).length };
}
// htFollow : peut-on poursuivre une tâche finie depuis la page ? Même forme que htAnswer, `question` vide. null : rien à
// proposer (passe ou run, tâche en cours, qui attend une réponse, ou dont le poste ne le connaît pas : pas de `follow`).
function htFollow(t, write) {
  if (!t || t.origin || t.state === 'running' || t.state === 'scheduled' || !t.follow || typeof t.follow !== 'object') return null;
  const why = t.far && t.far.down ? T('le poste « ' + (t.machine || '') + ' » ne répond plus : rien ne s’y commande tant qu’il ne répond pas', 'machine "' + (t.machine || '') + '" no longer answers: nothing can be ordered there until it does')
    : !write ? T('page en lecture seule', 'read-only page')
    : t.follow.can ? '' : String(t.follow.why || T('ce poste ne peut pas relancer cette tâche', 'this machine cannot restart this task'));
  return { question: '', can: !why, why, n: (t.turns || []).length };
}
// htTurns : l'historique des questions et réponses d'une tâche, du plus ancien au plus récent — ce qui se lit, rien
// d'autre : une entrée sans question ni réponse tombe. `by` : d'où la réponse a été donnée (page, relais, autre poste).
// Une suite n'a pas de question : `after` y dit, s'il est connu, sur quoi le tour d'avant avait fini.
function htTurns(t) {
  const out = [];
  for (const x of (t && Array.isArray(t.turns) ? t.turns : [])) {
    if (!x || typeof x !== 'object') continue;
    const question = typeof x.question === 'string' ? x.question.trim() : '', answer = typeof x.answer === 'string' ? x.answer.trim() : '';
    if (!question && !answer) continue;
    out.push({ question, answer, askedAt: typeof x.askedAt === 'number' && x.askedAt > 0 ? x.askedAt : null, answeredAt: typeof x.answeredAt === 'number' && x.answeredAt > 0 ? x.answeredAt : null, by: typeof x.by === 'string' ? x.by : '', ...(typeof x.after === 'string' && x.after.trim() ? { after: x.after.trim() } : {}) });
  }
  return out;
}
// htActs : les gestes d'une tâche, dans l'ordre. `write` : la page peut agir ; `live` : une session interactive ouverte
// porte son identifiant (tâche reprise dans un terminal) — on y va au lieu de la rouvrir. « Arrêter » tant qu'elle
// tourne (« arrêt demandé » une fois l'ordre parti) ; « Reprendre dans un terminal » pour toute tâche finie qui a une
// conversation ; « Enchaîner » quand son serveur le permet ; « Vu » dans « À toi » ; « Relancer ». Programmée : « Annuler » et « Lancer maintenant », rien d'autre —
// annulée, elle n'a pas de conversation à reprendre.
function htActs(t, write, live) {
  if (!t) return [];
  // Passe ou run : ses gestes restent sur son écran, sauf l'arrêt de la passe en cours d'un automate « prompt » d'ici (`stop`).
  if (t.origin) return t.origin === 'auto' && t.state === 'running' && t.stop ? (t.stopping ? ['stopping'] : write ? ['stop'] : []) : [];
  if (t.state === 'running') return t.stopping ? ['stopping'] : write ? ['stop'] : [];
  if (t.state === 'scheduled') return write ? ['cancel', 'now'] : [];
  const out = [], F = htFollow(t, write);
  if (!live && F && F.can) out.push('follow');
  if (live) out.push('session'); else if (write && t.state !== 'nostart' && t.state !== 'cancelled') out.push('resume');
  if (write && htSection(t) === 'mine') out.push('seen');
  if (write) out.push('again');
  return out;
}
// htAgain : « Relancer » — le formulaire prérempli (même poste, même type, même consigne, même dossier, même modèle), et
// de quoi prévenir d'abord (`made`) quand la tentative précédente a déjà créé quelque chose : relancer le créerait deux fois.
function htAgain(t) {
  const made = ((t && t.created) || []).map(l => l && typeof l.label === 'string' ? l.label.trim() : '').filter(Boolean);
  return { form: { host: (t && t.machine) || '', kind: (t.kind && t.kind.id) || '', text: t.text || '', cwd: t.cwd || '', model: t.model || '', notify: !!t.notify, ...(t.from ? { from: { id: t.from.id, title: t.from.title || '' } } : {}) }, made };
}
// htCopyForm : « Continuer sans terminal » — le formulaire d'une tâche qui part de la copie de la conversation d'un run
// terminé (`title` : ce qu'on en dit), sur le poste du lanceur (`host`) : c'est là qu'est la conversation. null : rien à copier.
function htCopyForm(it, host, title) {
  const r = it && it.kind === 'run' ? it.run : null, sid = r && (r.sessionId || it.sessionId);
  if (!r || r.running || !sid || r.cwdGone) return null;
  return { host: host || '', kind: 'session', text: '', cwd: '', model: '', notify: true, from: { id: sid, title: title || '' } };
}
// ── Les deux autres origines : passes des automatisations, runs du lanceur ───────────────────────────────────────────
// htPassRows : les passes des automates, en lignes de l'écran. `autos` : la vue des automates telle que leur écran la
// tient (ceux d'un autre poste portent `far`) ; `open` : les sessions ouvertes d'ici (dernier message de la passe en
// cours) ; `since` : minuit (une passe d'avant porte son jour) ; `locale` : pour l'heure. Une ligne par passe en cours
// et par passe finie qui a quelque chose à dire — une passe sans effet (`quiet`) n'en a pas, comme sur l'écran des
// automates. `mine` : l'automate la tient pour « à regarder » — passe en échec plus récente que son « vu » (`bad`), ou
// alerte de sa dernière passe. `stop` : sa passe en cours peut s'arrêter d'ici (automate « prompt » de ce poste).
function htPassRows(autos, open, since, locale) {
  const out = [], two = n => String(n).padStart(2, '0');
  const hm = at => new Date(at).toLocaleTimeString(locale, { hour:'2-digit', minute:'2-digit' });
  const when = at => { const d = new Date(at); return at >= since ? T('passe de ' + hm(at), 'pass of ' + hm(at)) : T('passe du ' + two(d.getDate()) + '/' + two(d.getMonth() + 1) + ' à ' + hm(at), 'pass of ' + two(d.getDate()) + '/' + two(d.getMonth() + 1) + ' at ' + hm(at)); };
  const word = { ok:T('a agi', 'acted'), nothing:T('rien à faire', 'nothing to do'), 'dry-run':T('à blanc', 'dry run'), conflict:T('conflit', 'conflict'), rejected:T('refusée', 'rejected'), stopped:T('arrêtée', 'stopped'), unknown:T('issue inconnue', 'unknown outcome') };
  for (const a of autos || []) {
    if (!a || !a.id) continue;
    const far = a.far || null, machine = far ? far.machine : '', tail = ' · ' + machine;
    const label = far && String(a.label || '').endsWith(tail) ? a.label.slice(0, -tail.length) : a.label || a.id;
    const base = { origin: 'auto', machine, ...(far ? { far: { at: far.at, down: !!far.down } } : {}), kind: (a.icon ? a.icon + ' ' : '') + label, auto: a.id };
    const seen = a.seenAt || 0, r = a.running || null;
    if (r) {
      const s = far ? null : (open || []).find(x => x && x.headless && (x.sessionId === r.sessionId || (r.pid && x.pid === r.pid))) || null;
      out.push({ ...base, id: 'pass:' + a.id + ':' + r.run, run: r.run, state: 'running', startedAt: r.at, endedAt: null, head: T('automatisation · ', 'automation · ') + when(r.at), mine: false, bad: false,
        stopping: !!r.stopping, stop: !far && a.prompt === true, reply: (s && s.reply) || '', apiError: (s && s.apiError) || null, mark: '⏳', word: T('en cours', 'running'), look: 'busy' });
    }
    for (const p of a.passes || []) {
      if (!p || !p.run || p.quiet || (r && p.run === r.run)) continue;
      const err = p.level === 'error', warn = p.level === 'warn', mine = p.at > seen && (err || (warn && !!a.last && a.last.run === p.run));
      const secs = typeof p.minutes === 'number' ? Math.round(p.minutes * 60) : null;
      out.push({ ...base, id: 'pass:' + a.id + ':' + p.run, run: p.run, state: err ? 'failed' : p.status || 'unknown', startedAt: p.at, endedAt: p.at + (secs || 0) * 1000, seconds: secs,
        costUsd: typeof p.costUsd === 'number' ? p.costUsd : null, head: T('automatisation · ', 'automation · ') + when(p.at), summary: p.summary || '', mine, bad: err,
        mark: err ? '✗' : warn ? '⚠' : p.status === 'stopped' ? '■' : p.status === 'ok' ? '✓' : '·', word: err ? T('échec', 'failed') : warn ? T('alerte', 'warning') : word[p.status] || String(p.status || ''),
        look: err ? (mine ? 'waiting' : 'idle') : warn ? (mine ? 'ask' : 'idle') : p.status === 'ok' ? 'done' : 'idle' });
    }
  }
  return out;
}
// htWider : les automates de l'écran, où chacun reçoit en plus ses passes d'avant minuit lues sur une fenêtre plus
// large (`wide` : la même vue, demandée depuis plus loin). Ce que l'écran des automates tient (passe en cours, « vu »,
// poste qui ne répond plus) reste ce qui fait foi ; un automate absent de `wide` est rendu tel quel.
function htWider(autos, wide) {
  const by = new Map((wide || []).filter(a => a && a.id).map(a => [a.id, a]));
  return (autos || []).map(a => {
    const w = a && by.get(a.id); if (!w) return a;
    const have = new Set((a.passes || []).map(p => p.run)), more = (w.passes || []).filter(p => p && !have.has(p.run));
    return more.length ? { ...a, passes: (a.passes || []).concat(more) } : a;
  });
}
// htRunRows : les runs du lanceur, en lignes de l'écran. `items` : les demandes telles que la liste les tient (une par
// ticket, avec tous ses runs : `runs`, sa couleur, et `todo` quand elle t'attend) ; `ref` : le numéro d'un ticket en
// clair. Une ligne par run qui est un `claude -p` — une étape scriptée (`scripted` : feu vert, livraison…) n'en est
// pas un. `mine` : le run que sa demande reprend, quand l'écran du lanceur la dit « à toi » ; `bad` : il a échoué.
function htRunRows(items, ref) {
  const out = [];
  for (const it of items || []) {
    if (!it || !it.run) continue;
    for (const x of it.runs || [it]) {
      const r = x && x.run; if (!r || !r.dir || x.scripted) continue;
      // La couleur du run est la sienne ; celle de la demande (« attend ta décision ») ne vaut que pour le run qu'elle reprend.
      const head = r.dir === it.run.dir, running = !!r.running, own = x.look || 'idle';
      const mine = !running && head && !!it.todo, bad = !running && own === 'waiting', look = running ? 'busy' : mine && !bad ? 'ask' : own;
      const secs = typeof r.minutes === 'number' ? Math.round(r.minutes * 60) : null;
      out.push({ origin: 'run', id: 'run:' + r.dir, machine: it.machine || '', hd: r.hd, dir: r.dir, phase: r.phase || '', kind: '🤖 ' + T('Lanceur', 'Launcher'), head: ref(r.hd) + ' · ' + r.phase + (r.title ? ' — ' + r.title : ''),
        state: running ? 'running' : bad ? 'failed' : 'done', startedAt: r.at, endedAt: running ? null : r.at + (secs || 0) * 1000, seconds: secs, costUsd: typeof r.costUsd === 'number' ? r.costUsd : null,
        reply: running ? x.reply || '' : '', summary: running ? '' : (mine && it.todo.text) || x.outcome || '', mine, bad,
        mark: running ? '⏳' : bad ? '✗' : mine ? '👉' : look === 'done' ? '✓' : '·', word: running ? T('en cours', 'running') : bad ? T('échec', 'failed') : mine ? T('t’attend', 'waits for you') : look === 'done' ? T('fini', 'done') : T('terminé', 'ended'), look });
    }
  }
  return out;
}
// htOtherView : ce qu'une ligne dit d'une passe ou d'un run — la même forme que htView pour une tâche.
function htOtherView(t, now) {
  const last = r => { const l = String(r || '').split('\n').map(x => x.trim()).filter(Boolean); return l.length ? l[l.length - 1].replace(/[*`#]/g, '').slice(0, 300) : ''; };
  const running = t.state === 'running';
  return { look: t.look || 'idle', mark: t.mark || '·', word: t.word || '', kind: t.kind || '', head: t.head || '',
    text: running ? (t.stopping ? T('arrêt demandé…', 'stop requested…') : last(t.reply)) : t.summary || '', apiError: running ? t.apiError || null : null, bad: !running && !!t.bad,
    span: running ? htSpan((now - t.startedAt) / 1000) : t.seconds != null ? htSpan(t.seconds) : '', by: '' };
}
// htRecent : les lignes d'une passe ou d'un run que la fenêtre de l'écran garde — en cours, « à toi », ou finie depuis `from`.
function htRecent(rows, from) {
  return (rows || []).filter(t => t && (t.state === 'running' || (t.mine && t.origin !== 'run') || (t.endedAt || t.startedAt || 0) >= from));
}
// htByOrigin : les lignes d'une origine. `origin` : null = toutes, 'task' (à la demande), 'auto', 'run'.
function htByOrigin(rows, origin) {
  return origin == null ? (rows || []) : (rows || []).filter(t => t && (t.origin || 'task') === origin);
}
// htOrigins : les origines que le filtre propose, avec le nombre de leurs lignes — « à la demande » toujours, les deux
// autres quand leur module est allumé (`on` : { auto, run }) ou qu'elles ont une ligne. Une seule : pas de filtre ([]).
function htOrigins(rows, on) {
  const n = { task: 0, auto: 0, run: 0 };
  for (const t of rows || []) if (t) n[t.origin || 'task']++;
  const out = ['task', 'auto', 'run'].filter(o => o === 'task' || (on && on[o]) || n[o]).map(o => ({ origin: o, n: n[o] }));
  return out.length > 1 ? out : [];
}
// htOriginSpread : la répartition par origine, pour le survol des compteurs — une ligne par origine qui a quelque chose
// en cours ou « à toi ». Rien à dire quand une seule origine a des lignes.
function htOriginSpread(rows, since) {
  const name = { task: T('à la demande', 'on request'), auto: T('automatisations', 'automations'), run: T('lanceur', 'launcher') }, out = [];
  const by = ['task', 'auto', 'run'].map(o => [o, (rows || []).filter(t => t && (t.origin || 'task') === o)]).filter(x => x[1].length);
  if (by.length < 2) return [];
  for (const [o, list] of by) {
    const c = htCounts(list, since);
    if (!c.running && !c.mine) continue;
    out.push(name[o] + ' : ' + [c.running ? T(c.running + ' en cours', c.running + ' running') : null, c.mine ? T(c.mine + ' à toi', c.mine + ' for you') : null].filter(Boolean).join(', '));
  }
  return out;
}
// htHostsOf : les postes de l'écran et le nombre de lignes de chacun — ceux de htMerge (les tâches), plus ceux que
// seules les passes ou les runs amènent (un poste qui a des automates sans le module des tâches). Celui-ci d'abord.
function htHostsOf(hosts, rows) {
  const out = (hosts || []).map(h => ({ ...h, n: 0 })), by = new Map(out.map(h => [h.name, h]));
  for (const t of rows || []) {
    if (!t) continue;
    const name = t.machine || ''; let h = by.get(name);
    if (!h) { h = { name, n: 0, at: t.far ? t.far.at : 0, down: !!(t.far && t.far.down) }; by.set(name, h); out.push(h); }
    h.n++;
  }
  return out.sort((a, b) => (a.name === b.name ? 0 : a.name === '' ? -1 : b.name === '' ? 1 : a.name < b.name ? -1 : 1));
}
// htFarTasks : les tâches d'un autre poste telles que la page les range avec celles d'ici — chacune porte son poste
// (`machine` : c'est à lui que ses gestes s'adressent), la date du relevé et si le poste ne répond plus (`far`), et
// ses dates sont ramenées à l'horloge d'ici (`shift`, en ms : deux postes n'ont pas la même heure à la seconde).
function htFarTasks(machine, tasks, shift, at, down) {
  const d = Number.isFinite(shift) ? shift : 0, mv = v => (typeof v === 'number' && v ? v + d : v);
  return (tasks || []).filter(t => t && t.id).map(t => ({ ...t, machine, far: { at, down: !!down }, startedAt: mv(t.startedAt), endedAt: mv(t.endedAt), seenAt: mv(t.seenAt), resumedAt: mv(t.resumedAt), ...(t.at ? { at: mv(t.at) } : {}),
    ...(t.turnAt ? { turnAt: mv(t.turnAt) } : {}), ...(Array.isArray(t.turns) && t.turns.length ? { turns: t.turns.map(x => (x && typeof x === 'object' ? { ...x, askedAt: mv(x.askedAt), answeredAt: mv(x.answeredAt) } : x)) } : {}) }));
}
// htShift : l'écart d'horloge retenu pour un autre poste. `raw` : celui que donne ce relevé (l'heure d'ici moins la
// sienne) — il porte le temps de trajet de la réponse, qui varie d'un relevé à l'autre ; `prev` : celui retenu jusque-là.
// Tant que `raw` reste proche de `prev` (jusqu'à 1 s de moins, jusqu'à 15 s de plus : une réponse lente), `prev`
// reste : sinon chaque relevé déplacerait de quelques millisecondes toutes les dates des tâches de ce poste, et le
// détail d'une tâche, qui se redessine quand elles changent, se redessinerait à chaque relevé.
function htShift(prev, raw) {
  if (!Number.isFinite(raw)) return Number.isFinite(prev) ? prev : 0;
  return Number.isFinite(prev) && raw >= prev - 1000 && raw <= prev + 15000 ? prev : raw;
}
// htMerge : les tâches de tous les postes lus. `own` : la vue de ce poste (null : module éteint ici, ou pas encore lue) ;
// `far` : nom → { view, at, down, shift }. Celles d'ici d'abord, puis les postes par ordre de nom ; un identifiant déjà
// rendu n'est pas redit. `ids` : tous les identifiants de tâches gardés, de tous les postes ; `hosts` : un par poste lu
// ('' : celui-ci), avec le nombre de ses tâches, la date de son relevé et s'il ne répond plus.
function htMerge(own, far) {
  const tasks = [], ids = [], hosts = [], seen = new Set();
  const add = (name, list, all, at, down) => {
    let n = 0;
    for (const t of list || []) { if (!t || !t.id || seen.has(t.id)) continue; seen.add(t.id); tasks.push(t); n++; }
    for (const id of all || []) ids.push(id);
    hosts.push({ name, n, at, down });
  };
  if (own) add('', own.tasks, own.ids, 0, false);
  for (const name of Object.keys(far || {}).sort()) { const f = far[name]; if (f && f.view) add(name, htFarTasks(name, f.view.tasks, f.shift, f.at, f.down), f.view.ids, f.at, !!f.down); }
  return { tasks, ids, hosts };
}
// htShown : les tâches que l'écran montre sous le filtre par poste. `pick` : null = tous, '' = celui-ci, sinon un nom.
function htShown(tasks, pick) {
  return pick == null ? (tasks || []) : (tasks || []).filter(t => ((t && t.machine) || '') === pick);
}
// htLive : les tâches que les compteurs comptent — celles des postes qui répondent. Le dernier relevé d'un poste qui
// ne répond plus reste affiché, mais rien ne dit qu'il est encore vrai.
function htLive(tasks) {
  return (tasks || []).filter(t => t && !(t.far && t.far.down));
}
// htSpread : la répartition par poste, pour le survol des compteurs — une ligne par poste qui a une tâche en cours ou
// « à toi », celui-ci d'abord. `hosts` : ceux de htMerge. Rien à dire avec un seul poste ; un poste qui ne répond plus
// est dit, sans chiffres.
function htSpread(tasks, since, hosts) {
  if ((hosts || []).length < 2) return [];
  const out = [];
  for (const h of hosts) {
    const who = h.name ? '🖧 ' + h.name : T('ce poste', 'this machine');
    if (h.down) { out.push(who + T(' : ne répond plus', ': no longer answers')); continue; }
    const c = htCounts((tasks || []).filter(t => t && ((t.machine || '') === h.name)), since);
    if (!c.running && !c.mine) continue;
    out.push(who + ' : ' + [c.running ? T(c.running + ' en cours', c.running + ' running') : null, c.mine ? T(c.mine + ' à toi', c.mine + ' for you') : null].filter(Boolean).join(', '));
  }
  return out;
}
// htHostChoices : les postes du formulaire — celui-ci, puis chaque autre poste qui répond. `ok` : il répond ;
// `offered` : il a le module (`here` pour celui-ci ; `host.headless` dans l'état d'un autre, sauf s'il a refusé la
// lecture de sa liste : `no`). Un poste plus ancien, ou sans le module, est listé « non proposé », jamais une erreur.
// `keep` : le poste que le formulaire porte déjà (brouillon) reste listé même s'il ne répond plus.
function htHostChoices(here, peers, no, keep) {
  const out = [{ host: '', ok: true, offered: !!here }];
  for (const p of peers || []) {
    if (!p || !p.name || out.some(c => c.host === p.name)) continue;
    if (p.ok) out.push({ host: p.name, ok: true, offered: !!(p.host && p.host.headless === true) && !(no || []).includes(p.name) });
    else if (p.name === keep) out.push({ host: p.name, ok: false, offered: false });
  }
  if (keep && !out.some(c => c.host === keep)) out.push({ host: keep, ok: false, offered: false });
  return out;
}
// htCell : la case des tâches dans la ligne des signaux — « n en cours, m à toi ». Orange quand une tâche attend dans
// « À toi », rouge sur un échec non vu ; null quand il n'y a rien à dire (rien en cours, rien à toi).
function htCell(tasks, since) {
  const c = htCounts(tasks, since);
  if (!c.running && !c.mine) return null;
  const parts = [c.running ? T(c.running + ' en cours', c.running + ' running') : null, c.mine ? T(c.mine + ' à toi', c.mine + ' for you') : null].filter(Boolean);
  const others = (tasks || []).some(t => t && t.origin);   // des passes ou des runs sont comptés : la case le dit
  const tip = [others ? T('Tout ce qui tourne sans terminal : tâches à la demande, passes des automatisations, runs du lanceur.', 'Everything that runs without a terminal: tasks on request, passes of the automations, runs of the launcher.') : T('Tâches sans terminal, lancées à la demande.', 'Tasks without a terminal, started on request.'),
    c.failed ? T(c.failed + (c.failed > 1 ? ' en échec, pas encore vues' : ' en échec, pas encore vue'), c.failed + ' failed, not seen yet') : null,
    c.scheduled ? T(c.scheduled + (c.scheduled > 1 ? ' programmées, pas encore parties' : ' programmée, pas encore partie'), c.scheduled + ' scheduled, not started yet') : null,
    c.mine > c.failed ? (others ? T((c.mine - c.failed) + (c.mine - c.failed > 1 ? ' t’attendent' : ' t’attend'), (c.mine - c.failed) + ' waiting for you') : T((c.mine - c.failed) + (c.mine - c.failed > 1 ? ' butent ou sont à lire' : ' bute ou est à lire'), (c.mine - c.failed) + ' blocked or to read')) : null,
    T('Clic : ouvrir l’écran « Sans terminal »', 'Click: open the "Without a terminal" screen')].filter(Boolean).join('\n');
  return { key: 'headless', icon: '⚙', label: T('sans terminal', 'no terminal'), big: parts.join(', '), level: c.failed ? 'waiting' : c.mine ? 'ask' : 'busy', stale: false, tip, go: { view: 'headless' } };
}
// htGroupOf : ce que la liste des sessions fait des tâches. `ids` : tous les identifiants de tâches que le serveur
// garde, anciennes comprises ; `open` : les sessions ouvertes du poste. La session SANS TERMINAL qui porte l'identifiant
// d'une tâche est absorbée par elle (`absorbed`) ; une session INTERACTIVE du même identifiant (tâche reprise dans un
// terminal) ne l'est jamais — elle reste visible, et l'élément de la tâche y renvoie (`resumed`). `ids` écarte aussi
// ces identifiants de « Fermées ». Un élément par tâche lue (`items`, clé « task:<id> ») : il ne figure dans aucun
// groupe de la liste, il sert au détail. La tâche d'un autre poste porte ce poste (`machine`) : sa conversation se lit
// par le relais, comme celle d'une session de là-bas ; `open` contient alors aussi les sessions des autres postes
// (jamais sans terminal : peers.ts les écarte), pour y trouver celle d'une tâche reprise dans un terminal là-bas.
function htGroupOf(tasks, ids, open) {
  const all = new Set(ids || []), absorbed = new Set(), live = new Map(), auto = new Map();
  for (const t of tasks || []) if (t && t.id) all.add(t.id);
  for (const s of open || []) {
    if (!s || !all.has(s.sessionId)) continue;
    if (s.headless) { absorbed.add(s.sessionId); auto.set(s.sessionId, s); } else live.set(s.sessionId, s);
  }
  const items = (tasks || []).filter(t => t && t.id).map(t => {
    const s = auto.get(t.id) || null, k = t.kind || {};
    return { kind: 'task', key: 'task:' + t.id, task: t, running: t.state === 'running', look: htLook(t), sessionId: ['nostart', 'scheduled', 'cancelled'].includes(t.state) ? null : t.id, ...(t.machine ? { machine: t.machine } : {}),
      title: (k.icon ? k.icon + ' ' : '') + (k.label || k.id || '') + ' · ' + (t.head || ''), at: t.startedAt, since: t.endedAt || t.startedAt,
      model: (s && s.model) || t.model || null, tokens: s ? s.tokens || null : null, resumed: live.has(t.id) ? t.id : null };
  });
  return { items, absorbed, ids: all };
}
// Sous-titre d'une tâche dans une liste de la page (« Consultées récemment ») : son état, puis ce qu'elle dit.
function taskSub(it) { const v = htView(it.task, Date.now() - skew); return v.word + (v.text ? ' · ' + v.text : ''); }
// newFormMode : le formulaire « Nouvelle session » s'ouvre-t-il en mode sans terminal ? `offered` : une tâche peut
// partir — le module est allumé sur le poste visé, ou sur un autre quand aucun n'est demandé. Jamais pour une session source (copie d'une conversation, session fille). Un brouillon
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
// (`headless`), le poste (`host`), le type (`kind`), la consigne, le dossier, le modèle, « me prévenir », « une tâche
// par ligne » (`lines`). L'heure d'un lancement différé n'y est pas : elle se choisit au lancement.
function htDraft(f, id) {
  return { id: id || '', cwd: f.cwd || '', host: f.host || '', prompt: f.text || '', model: f.model || '', branch: '', forkFrom: '', forkTitle: '', tags: [], attachments: [],
    headless: true, kind: f.kind || '', notify: !!f.notify, ...(f.lines ? { lines: true } : {}) };
}
// htKindPick : le type choisi dans le formulaire — celui demandé s'il est proposé, sinon le premier (« Comme une
// session » sur un poste à jour ; un poste plus ancien, qui ne l'a pas, donne son premier type à lui).
function htKindPick(kinds, want) {
  const l = kinds || [];
  return l.find(k => k.id === want) || l[0] || null;
}

// ── Lecture ──────────────────────────────────────────────────────────────────────────────────────────────────────────
let htPending = new URLSearchParams(location.search).get('task');   // ?task=<id> (notification) : ouverte une fois la liste lue
const HT_READ_MS = 15000;   // une lecture sans réponse est abandonnée : le poste est dit injoignable, son dernier relevé reste
// La liste d'un poste ('' : celui-ci), lue à part des autres et montrée dès qu'elle arrive.
async function htRead(host) {
  if (htBusy.has(host)) return;
  htBusy.add(host);
  // undefined : pas de réponse (le dernier relevé reste) ; null : la liste n'existe pas là-bas (module éteint, version plus ancienne).
  let v; try { const r = await fetch(htApi(host, '/api/headless?hours=' + htHours), { cache:'no-store', signal: AbortSignal.timeout(HT_READ_MS) }); v = r.ok ? await r.json() : r.status === 404 ? null : undefined; } catch { v = undefined; }
  htBusy.delete(host);
  if (v) aheadStep(htAhead.marks, v, Date.now());   // les gestes en route tiennent sur le relevé reçu (ahead, app.js)
  if (!host) { if (v !== undefined) htOwn = v; }
  else if (v) { htNo.delete(host); htFar[host] = { view: v, at: Date.now(), down: false, shift: htShift(htFar[host] ? htFar[host].shift : NaN, typeof v.now === 'number' ? Date.now() - skew - v.now : NaN) }; }
  else if (v === null) { htNo.add(host); delete htFar[host]; }
  else if (htFar[host]) htFar[host].down = true;
  whenQuiet('headless', htAdopt);
}
// Ce qui vient d'être lu, montré : la liste (une session absorbée la quitte), l'écran ou le détail, les compteurs.
function htAdopt() {
  htAll = htOwn || Object.keys(htFar).length ? htMerge(htOwn, htFar) : null;
  if (!htBusy.size || htData) htData = htAll;           // « lu » pour le reste de la page : une fois le premier tour fini
  if (!data) return;
  htBadge();
  renderList();
  if (newMode && htNewOn() && htRenderNew.sig !== htFormSig()) { htFormRead(); renderDetail(true); }   // le poste du formulaire vient d'être lu, ou ne propose plus rien
  else if (htMode) renderHeadless(); else renderDetail();
  try { renderSignals(); renderStatus(); } catch (e) { console.log('[sessions] signaux :', e); }
  // ?task=<id> : ouverte dès que sa tâche est lue ; introuvable une fois tous les postes lus, l'écran s'ouvre.
  if (htPending && htAll && (htAll.tasks.some(t => t.id === htPending) || !htBusy.size)) { const id = htPending; htPending = null; openTask(id); }
}
async function loadHeadless(force) {
  if (headlessOff()) { htData = null; htAll = null; htOwn = null; return; }
  if (document.visibilityState === 'hidden' && htData && !force) return;
  // Rien ne tourne et rien n'est regardé : une lecture toutes les 30 s suffit.
  const watched = htMode || (newMode && htNewOn()) || (selected && /^task:/.test(selected)) || htTasks().some(t => t.state === 'running');
  if (!force && htData && !watched && Date.now() - htAt < 30000) return;
  htAsked = true; htAt = Date.now();
  const hosts = htHosts();
  for (const n of Object.keys(htFar)) if (!hosts.some(p => p.name === n)) delete htFar[n];   // poste retiré de la configuration
  if (!htHere()) htOwn = null;
  // Un poste qui ne répond pas à ce serveur n'est pas demandé : son dernier relevé reste, dit comme tel.
  for (const p of hosts) if (!p.ok && htFar[p.name]) htFar[p.name].down = true;
  htReadWide();
  const runs = [...(htHere() ? [htRead('')] : []), ...hosts.filter(p => p.ok).map(p => htRead(p.name))];
  if (runs.length) await Promise.all(runs); else htAdopt();
}
const htTasks = () => (htAll && htAll.tasks) || [];
// Écran ouvert : les passes d'avant minuit, demandées à la route des automates sur la fenêtre de l'écran (30 s au plus
// tôt, ou dès que la fenêtre change). Le serveur ne garde que 8 jours de passes : « Voir plus » ne remonte pas au-delà.
async function htReadWide() {
  if (!htMode || automationsOff()) return;
  if (htWide && htWideHours === htHours && Date.now() - htWideAt < 30000) return;
  if (htReadWide.busy) return;
  htReadWide.busy = true; const hours = htHours;
  let list = null; try { list = await automationsSince(Date.now() - skew - hours * 3600e3); } catch { list = null; }
  htReadWide.busy = false; htWideAt = Date.now();
  if (list) { htWide = list; htWideHours = hours; htMemo = null; if (htMode) renderHeadless(); }
}
// Les lignes des deux autres origines, tirées de ce que leurs écrans tiennent déjà (voir en tête). Recalculées quand
// l'un de ces relevés change, au plus tard toutes les 5 s (la fenêtre avance).
let htMemo = null;
function htOtherRows() {
  if (!data) return [];
  const m = htMemo, at = Date.now();
  if (m && m.data === data && m.auto === autoData && m.run === runData && m.wide === htWide && m.hours === htHours && at - m.at < 5000) return m.rows;
  const rows = []; let runs = [];
  try {
    if (!automationsOff() && autoData) rows.push(...htPassRows(htWider(autoData.automations, htWide), data.sessions, midnight(), LOCALE));
    if (!launcherOff() && runData) { runs = htRunRows(runGroup().items, refOf); rows.push(...runs); }
  } catch (e) { console.log('[sessions] sans terminal, autres origines :', e); }
  htMemo = { data, auto: autoData, run: runData, wide: htWide, hours: htHours, at, rows: htRecent(rows, at - skew - htHours * 3600e3), runs };
  return htMemo.rows;
}
// Tous les runs que l'écran du lanceur tient, hors de la fenêtre de l'écran compris : c'est là que se lit l'état du
// ticket d'une tâche (htTicketAt). Aucun quand le module « launcher » est éteint.
const htRuns = () => { htOtherRows(); return (htMemo && htMemo.runs) || []; };
// Tout ce que l'écran liste : les tâches de tous les postes lus, puis les passes et les runs.
const htRows = () => htTasks().concat(htOtherRows());
// Les sessions où chercher celle d'une tâche : celles d'ici, et celles des autres postes (tâche reprise dans un terminal là-bas).
const htOpen = () => (data ? data.sessions : []).concat(...((data && data.peers) || []).map(p => (p && p.ok && p.sessions) || []));
const htGroup = () => headlessOff() || !htAll ? { items: [], absorbed: new Set(), ids: new Set() } : htGroupOf(htAll.tasks, htAll.ids, htOpen());
// La case des signaux compte les postes qui répondent ; son survol dit la répartition quand il y en a plusieurs.
// Elle compte les trois origines ; le survol dit aussi la répartition par origine.
function headlessCell() {
  if (headlessOff()) return null;
  const others = htOtherRows();
  if (!htAll && !others.length) return null;
  const live = htLive(htTasks().concat(others)), c = htCell(live, midnight());
  if (!c) return null;
  const spread = htOriginSpread(live, midnight()).concat(htSpread(live, midnight(), htHostsOf(htAll ? htAll.hosts : [], live)));
  if (spread.length) { const l = c.tip.split('\n'); l.splice(l.length - 1, 0, ...spread); c.tip = l.join('\n'); }
  return c;
}
// Le bouton ⚙ de la barre : montré quand un poste a le module, avec le nombre de lignes « à toi » — tâches, passes et
// runs —, tous postes joignables. Redit à chaque dessin de la liste (renderList) : les passes et les runs changent sans
// que les tâches soient relues.
function htBadge() {
  const b = $('headbtn'), n = $('headn'); if (!b || !n) return;
  if (headlessOff()) return;
  const c = htCounts(htLive(htRows()), midnight());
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
// Les liens d'une tâche : un « créé » en tête (→), puis ses liens, chacun avec le pictogramme de ce qu'il est
// (htLinkKind) — une pull request dit son dépôt et son numéro, un lien simple son hôte. Nouvel onglet, sans rien
// transmettre à la page ouverte ; l'adresse entière se lit au survol. Un fichier de la tâche s'ouvre dans son détail.
function htLinkEls(t) {
  return htLinks(t).map(l => {
    const k = htLinkKind(l, citedIds), text = (l.made ? '→ ' : '') + (k.icon ? k.icon + ' ' : '') + k.text;
    if (!l.url && !l.file) return el('span', 'htmade', text);
    const a = el('a', 'htlk ' + k.type + (l.made ? ' htmade' : ''), text); a.dataset.link = k.type;
    if (k.type === 'link' && k.host) a.append(el('span', 'htlkhost', ' · ' + k.host));
    if (l.file) { a.href = '#'; a.title = k.tip; a.onclick = e => { e.preventDefault(); e.stopPropagation(); htShowFile(t, l.file); }; return a; }
    a.href = l.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = [k.tip, k.text !== l.label ? l.label : null, l.host, l.url].filter(Boolean).join('\n');
    a.onclick = e => e.stopPropagation();
    return a;
  });
}
// Ce qu'une ligne ajoute à ses liens : le texte à copier que la tâche a rendu, et où en est son ticket chez le lanceur
// (module « launcher » allumé, ticket qu'il connaît — sinon rien). Un clic mène au texte, ou au run chez le lanceur.
function htExtraEls(t) {
  const out = [];
  if (t.origin) return out;
  if (htLeft(t).paste) {
    const a = el('a', 'htlk paste', T('📋 texte à copier', '📋 text to copy')); a.href = '#'; a.dataset.link = 'paste';
    a.title = T('Cette tâche a rendu un texte à coller ailleurs : l’ouvrir pour le copier. Rien n’a été envoyé.', 'This task returned a text to paste elsewhere: open it to copy it. Nothing was sent.');
    a.onclick = e => { e.preventDefault(); e.stopPropagation(); htShowFile(t, 'draft.txt'); }; out.push(a);
  }
  const s = launcherOff() ? null : htTicketAt(t, htRuns(), citedIds);
  if (s) {
    const a = el('a', 'htat ' + s.look, '🤖 ' + refOf(s.hd) + T(' chez le lanceur : ', ' at the launcher: ') + (s.phase ? s.phase + ' · ' : '') + s.word); a.href = '#'; a.dataset.at = s.state;
    a.title = T('Où en est ce ticket chez le lanceur — ouvre ce run sur son écran', 'Where this ticket stands at the launcher — opens this run on its screen');
    a.onclick = e => { e.preventDefault(); e.stopPropagation(); openRunAt(s.hd, s.dir); }; out.push(a);
  }
  return out;
}
// Un fichier de la tâche, depuis un lien : son détail s'ouvre, sur ce fichier (le compte rendu et le texte à copier y
// ont leur place à eux).
function htShowFile(t, name) {
  const key = 'task:' + t.id, it = byKey(key); if (!it) return;
  if (selected !== key || detailKey !== key) select(key, true);
  if (name === 'report.md' || name === 'draft.txt') { const x = document.querySelector(name === 'draft.txt' ? '.htpaste' : '.htreport'); if (x) x.scrollIntoView({ block: 'nearest' }); else htGoTo = name; return; }
  if (!(htFile && htFile.key === key && htFile.name === name)) htOpenFile(it, name);
}
// D'où une tâche a été lancée, vu de SON poste (`far` : elle tourne sur un autre que celui-ci).
const htByText = (by, far) => ({ page:far ? T('la page de son poste', 'the page of its machine') : T('la page de ce poste', 'the page of this machine'), remote:T('à distance, par le relais', 'remotely, through the relay'), peer:T('un autre de tes postes', 'another of your machines'),
  local:far ? T('un process de son poste, sans navigateur (script ou session)', 'a process of its machine, without a browser (script or session)') : T('un process de ce poste, sans navigateur (script ou session)', 'a process of this machine, without a browser (script or session)') })[by] || by || '';
const htDown = t => !!(t && t.far && t.far.down);
// Le poste d'une tâche d'ailleurs, en puce ; son survol dit de quand date ce qu'on en lit s'il ne répond plus.
function htHostEl(t) {
  const h = htHostOf(t); if (!h) return null;
  const x = el('span', 'hthost' + (htDown(t) ? ' down' : ''), '🖧 ' + h + (htDown(t) ? T(' · ne répond plus', ' · no longer answers') : ''));
  x.title = htDown(t) ? T('Le poste « ' + h + ' » ne répond plus : ce qui se lit ici date de son dernier relevé, il y a ' + ago(Date.now() - t.far.at) + '. Rien ne s’y commande tant qu’il ne répond pas.', 'Machine "' + h + '" no longer answers: what reads here dates from its last reading, ' + ago(Date.now() - t.far.at) + ' ago. Nothing can be ordered there until it answers.')
    : T('Cette tâche tourne sur le poste « ' + h + ' » : ses gestes, ses fichiers et sa conversation passent par lui.', 'This task runs on machine "' + h + '": its actions, its files and its conversation go through it.');
  return x;
}
// Une ligne s'ouvre : le détail d'une tâche ici ; une passe sur l'écran des automatisations, un run sur celui du lanceur.
function htOpenRow(t) {
  if (t.origin === 'auto') openPass(t.auto + ':' + t.run);
  else if (t.origin === 'run') openRunAt(t.hd, t.dir);
  else select('task:' + t.id, true);
}
// Les boutons d'une tâche. `short` : sur une ligne de l'écran (libellés courts). Aucun ordre vers un poste qui ne répond plus.
function htActEls(t, short) {
  const live = t.origin ? null : htGroup().items.find(x => x.task.id === t.id), acts = htActs(t, canWrite && !htDown(t), !!(live && live.resumed)), out = [];
  for (const a of acts) {
    if (a === 'stopping') { out.push(el('span', 'meta htstopping', T('arrêt demandé…', 'stop requested…'))); continue; }
    if (a === 'now' && short) continue;        // « Lancer maintenant » : dans le détail seulement
    if (a === 'follow' && !short) continue;    // « Enchaîner » : sur la ligne ; le détail porte le champ
    const b = el('button', a === 'seen' ? 'aseen' : a === 'resume' && !short ? 'primary' : null,
      a === 'cancel' ? T('✕ Annuler', '✕ Cancel') : a === 'now' ? T('▶ Lancer maintenant', '▶ Start now')
      : a === 'stop' ? T('■ Arrêter', '■ Stop') : a === 'seen' ? T('✓ Vu', '✓ Seen') : a === 'again' ? T('↺ Relancer', '↺ Run again') : a === 'follow' ? T('↪ Enchaîner', '↪ Carry on')
      : a === 'session' ? T('→ Session ouverte', '→ Open session') : short ? T('↻ Reprendre', '↻ Resume') : T('↻ Reprendre dans un terminal', '↻ Resume in a terminal'));
    b.type = 'button';
    b.title = a === 'stop' && t.origin ? T('Arrête cette passe : son process et ce qu’il a lancé. Rien d’autre n’est arrêté ; la passe suivante partira à son heure.', 'Stops this pass: its process and what it started. Nothing else is stopped; the next pass will start at its time.')
      : a === 'stop' ? T('Arrête cette tâche : son process et ce qu’il a lancé. Rien d’autre n’est arrêté.', 'Stops this task: its process and what it started. Nothing else is stopped.')
      : a === 'cancel' ? T('Cette tâche ne partira pas. Elle reste lisible dans « Terminées », d’où elle se relance.', 'This task will not start. It stays readable under "Finished", where it can be run again.')
      : a === 'now' ? T('Fait partir cette tâche tout de suite, sans attendre son heure', 'Starts this task right away, without waiting for its time')
      : a === 'seen' ? T('Ne plus ranger cette tâche dans « À toi »', 'Stop listing this task under "For you"')
      : a === 'again' ? T('Ouvre le formulaire prérempli : même type, même consigne, même dossier. Rien n’est lancé sans toi.', 'Opens the form prefilled: same kind, same instruction, same folder. Nothing starts without you.')
      : a === 'follow' ? T('Ouvre cette tâche, le champ prêt : ton message relance sa session, sans terminal', 'Opens this task with the field ready: your message restarts its session, without a terminal')
      : a === 'session' ? T('Cette tâche a été reprise dans un terminal : ouvrir cette session', 'This task was resumed in a terminal: open that session')
      : 'claude --resume ' + t.id + T(' — rouvre sa conversation dans un onglet de terminal, pour lui répondre ou la poursuivre', ' — reopens its conversation in a terminal tab, to answer it or carry on');
    b.onclick = e => { e.stopPropagation(); if (a === 'stop' && t.origin) htStopPass(t); else if (a === 'stop') htStop(t); else if (a === 'cancel') htCancel(t); else if (a === 'now') htStartNow(t); else if (a === 'seen') htSeen(t); else if (a === 'again') htRunAgain(t); else if (a === 'follow') htFollowOpen(t); else if (a === 'session') select(t.id, true); else htResume(t); };
    out.push(b);
  }
  return out;
}
function htRowEl(t, now) {
  const v = t.origin ? htOtherView(t, now) : htView(t, now), r = el('div', 'htrow ' + v.look + (htFlash === t.id ? ' flash' : '') + (htDown(t) ? ' stale' : '')); r.dataset.task = t.id;
  if (t.origin) r.dataset.origin = t.origin;
  r.onclick = () => htOpenRow(t);
  r.title = t.origin === 'auto' ? T('Ouvrir cette passe sur l’écran des automatisations : compte rendu, conversation, historique. Ses gestes sont là-bas.', 'Open this pass on the automations screen: report, conversation, history. Its actions are there.')
    : t.origin === 'run' ? T('Ouvrir ce run sur l’écran du lanceur : sa demande, son résultat, sa conversation. Ses gestes sont là-bas.', 'Open this run on the launcher screen: its request, its result, its conversation. Its actions are there.')
    : T('Ouvrir le détail de cette tâche : consigne, compte rendu, conversation', 'Open the detail of this task: instruction, report, conversation');
  const l1 = el('div', 'htl1'), st = el('span', 'htst'); st.append(el('span', 'htmk', v.mark), ' ' + v.word);
  const hd = el('span', 'hthd', t.origin ? v.head : v.head ? '« ' + v.head + ' »' : ''); hd.title = t.origin ? v.head : t.text || '';
  const cost = htCost(t, LOCALE);
  l1.append(st, el('b', 'htkind', v.kind));
  { const h = htHostEl(t); if (h) l1.append(h); }
  l1.append(hd, el('span', 'htmeta', [t.state === 'scheduled' && !t.origin ? htWhen(t.at, now, LOCALE) : v.span, cost, v.by].filter(Boolean).join(' · ')));
  const acts = el('span', 'htacts'); acts.append(...htActEls(t, true)); if (acts.childNodes.length) l1.append(acts);
  r.append(l1);
  const l2 = el('div', 'htl2');
  // Elle bute sur une question : la question se lit en entier, avec le champ de réponse, sous la ligne.
  const A = htAnswer(t, canWrite);
  if (v.apiError) l2.append(el('span', 'htnow bad', '⛔ ' + blockedLabel(v.apiError)));
  else if (v.text && !A) { const x = el('span', 'htnow' + (v.bad ? ' bad' : ''), v.text); x.title = v.text; l2.append(x); }
  l2.append(...htLinkEls(t), ...htExtraEls(t));
  if (l2.childNodes.length) r.append(l2);
  if (A) r.append(htAnswerBox(t, A, true));
  return r;
}
// ── Répondre à une tâche qui bute ────────────────────────────────────────────────────────────────────────────────────
// Pièces jointes d'une réponse : une zone par tâche. Un poste d'une version d'avant ne dit pas `attach` : sa tâche ne
// pourrait pas lire le fichier, rien n'y est proposé.
const htAttKey = id => 'ht:' + id;
const htTakes = host => { const v = htViewOf(host); return !!(v && v.attach); };
const htDrafts = new Map();            // réponses en cours de saisie : identifiant de la tâche → texte (survit aux redessins)
const htSending = new Set();           // tâches dont la réponse est en route
// « Enchaîner » depuis une ligne : le détail de la tâche s'ouvre, le curseur dans son champ.
function htFollowOpen(t) { htOpenRow(t); const n = (htDrafts.get(t.id) || '').length; htFocusBack({ id: t.id, from: n, to: n }); }
// La question d'une tâche qui bute, en clair, et de quoi y répondre : un champ et « Répondre » (Ctrl+Entrée) — ou, sans
// réponse possible d'ici, la raison. `row` : sur une ligne de l'écran (un clic dans la boîte n'ouvre pas le détail) ;
// dans le détail, « Reprendre dans un terminal » est redit à côté. Sans question (htFollow) : une suite à une tâche finie.
function htAnswerBox(t, A, row) {
  const box = el('div', 'htask' + (row ? ' inrow' : '')); box.dataset.task = t.id;
  if (row) box.onclick = e => e.stopPropagation();
  const ask = !!A.question;
  if (ask) { const q = el('div', 'htq'); q.append(el('span', 'htqm', '❓ '), A.question); box.append(q); }
  if (ask && A.n) box.append(el('div', 'meta htqn', T(A.n > 1 ? A.n + ' messages déjà envoyés — voir le détail' : '1 message déjà envoyé — voir le détail', A.n + ' message(s) already sent — see the detail')));
  if (!A.can) { box.append(el('div', 'meta htnoans', (ask ? T('Pas de réponse possible d’ici : ', 'No answer possible from here: ') : T('Pas de suite possible d’ici : ', 'Cannot be carried on from here: ')) + A.why)); return box; }
  const busy = htSending.has(t.id), ta = el('textarea', 'htansin'); ta.dataset.task = t.id; ta.dataset.q = A.question; ta.rows = 2; ta.maxLength = 20000; ta.disabled = busy;
  ta.placeholder = ask ? T('Ta réponse — sa session reprend sans terminal', 'Your answer — its session resumes without a terminal') : T('Un nouveau message — sa session reprend sans terminal, avec tout ce qu’elle sait déjà', 'A new message — its session resumes without a terminal, with all it already knows'); ta.setAttribute('aria-label', ask ? T('Réponse à la question de la tâche', 'Answer to the question of the task') : T('Nouveau message à la tâche', 'New message to the task'));
  ta.value = htDrafts.get(t.id) || '';
  const go = el('button', 'primary htansgo', busy ? T('envoi…', 'sending…') : ask ? T('Répondre', 'Answer') : T('Envoyer', 'Send')); go.type = 'button'; go.disabled = busy || !ta.value.trim();
  go.title = !ask ? T('Envoie ce message à cette tâche (Ctrl+Entrée) : sa session reprend sans terminal, sur son poste, avec les droits de son type. Son compte rendu d’avant reste dans ses fichiers.', 'Sends this message to this task (Ctrl+Enter): its session resumes without a terminal, on its machine, with the rights of its kind. Its earlier report stays among its files.')
    : T('Envoie ta réponse à cette tâche (Ctrl+Entrée) : sa session reprend sans terminal, sur son poste, avec les droits de son type. Elle repassera « à toi » si elle bute de nouveau.', 'Sends your answer to this task (Ctrl+Enter): its session resumes without a terminal, on its machine, with the rights of its kind. It comes back under "For you" if it gets stuck again.');
  const send = () => { if (!go.disabled) htSendAnswer(t, ta.value, ask); };
  ta.oninput = () => { if (ta.value) htDrafts.set(t.id, ta.value); else htDrafts.delete(t.id); go.disabled = htSending.has(t.id) || !ta.value.trim(); };
  ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
  go.onclick = send;
  const bar = el('div', 'htansbar'); bar.append(go);
  if (!row) { const rs = el('button', null, T('↻ Reprendre dans un terminal', '↻ Resume in a terminal')); rs.type = 'button'; rs.title = T('Plutôt qu’écrire ici : rouvre sa conversation dans un onglet de terminal', 'Instead of writing here: reopens its conversation in a terminal tab'); rs.onclick = () => htResume(t); bar.append(rs); }
  bar.append(el('span', 'meta', T('Ctrl+Entrée · ou « Reprendre » dans un terminal', 'Ctrl+Enter · or "Resume" in a terminal')));
  box.append(ta); if (!busy && htTakes(htHostOf(t))) box.append(attachBar(htAttKey(t.id)));
  box.append(bar);
  return box;
}
// Tape-t-on une réponse à une tâche qui l'attend toujours ? L'écran ne se redessine alors pas de lui-même : le champ
// garderait son texte (htDrafts), mais un téléphone y perdrait son clavier.
function htTyping() {
  const a = document.activeElement;
  if (!a || !a.classList || !a.classList.contains('htansin') || !$('main').contains(a)) return false;
  const t = htTasks().find(x => x.id === a.dataset.task);
  const A = t && (htAnswer(t, canWrite) || htFollow(t, canWrite));
  return !!A && A.can && A.question === a.dataset.q && !htSending.has(t.id);
}
// Le champ de réponse où l'on tapait, à retrouver après un redessin imposé (lecture d'un compte rendu, filtre).
function htFocusKept() { const a = document.activeElement; return a && a.classList && a.classList.contains('htansin') ? { id: a.dataset.task, from: a.selectionStart, to: a.selectionEnd } : null; }
function htFocusBack(k) {
  if (!k) return;
  const x = [...$('main').querySelectorAll('textarea.htansin')].find(e => e.dataset.task === k.id);
  if (x && !x.disabled) { x.focus(); try { x.setSelectionRange(k.from, k.to); } catch { /* champ sans sélection */ } }
}
// La réponse part au poste de la tâche ; au retour, la ligne est « En cours » (ou le refus est dit, la réponse gardée).
async function htSendAnswer(t, text, ask) {
  const answer = String(text || '').trim();
  if (!canWrite || !answer || htSending.has(t.id)) return;
  const akey = htAttKey(t.id), host = htHostOf(t);
  if (attBusy(akey)) return say(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  htSending.add(t.id); if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (htMode) renderHeadless(true); else renderDetail(true);
  // Tâche d'un autre poste : ses pièces y sont d'abord recopiées, le message cite leur chemin là-bas (échec : déjà dit).
  const full = await farAttach({ machine: host }, attKept(akey).map(a => a.path), withAttachments(akey, answer));
  if (full === null) { htSending.delete(t.id); if (htMode) renderHeadless(true); else renderDetail(true); return; }
  let x; try { x = await postJson(htApi(host, '/api/headless/answer'), { id: t.id, text: full }); } catch { x = { error: T('échec de la demande', 'request failed') }; }
  htSending.delete(t.id);
  if (x && x.error) say((ask ? T('réponse refusée : ', 'answer refused: ') : T('message refusé : ', 'message refused: ')) + x.error);
  else { htDrafts.delete(t.id); clearAttachments(akey); say(ask ? T('réponse envoyée — la tâche reprend, sans terminal', 'answer sent — the task resumes, without a terminal') : T('message envoyé — la tâche reprend, sans terminal', 'message sent — the task resumes, without a terminal')); }
  await loadHeadless(true);
  if (htMode) renderHeadless(true); else renderDetail(true);
}
function renderHeadless(force) {
  const main = $('main'), D = htAll || (htBusy.size ? null : { tasks: [], ids: [], hosts: [] }), now = Date.now() - skew;
  // Tout ce que l'écran liste : les tâches, puis les passes des automatisations et les runs du lanceur (modules allumés).
  const others = htOtherRows(), all = D ? D.tasks.concat(others) : others, hosts = htHostsOf(D ? D.hosts : [], all);
  const origins = htOrigins(all, { auto: !automationsOff(), run: !!data && !launcherOff() });
  // Le filtre ne vaut que pour un poste lu : un poste retiré depuis rend l'écran à tous les postes. Idem pour une origine.
  if (htPick != null && D && !hosts.some(h => h.name === htPick)) htPick = null;
  if (htOrigin != null && !origins.some(o => o.origin === htOrigin)) htOrigin = null;
  const sig = JSON.stringify([D ? D.tasks : null, D ? D.hosts : null, others, htOrigin, origins, htOwn ? [htOwn.canRun, htOwn.why] : null, htPick, Math.floor(now / 30000), htHours, canWrite, htFlash, htOpen().filter(s => !s.headless && D && (D.ids || []).includes(s.sessionId)).map(s => s.sessionId),
    D && !launcherOff() && htRuns().length ? D.tasks.map(t => ((t.created || []).length || (t.links || []).length ? htTicketAt(t, htRuns(), citedIds) : null)) : null]);
  if (detailKey === '__headless__' && !force && (renderHeadless.sig === sig || htTyping())) return;
  renderHeadless.sig = sig; detailKey = '__headless__';
  const keepScroll = main.scrollTop, typing = htFocusKept(); main.replaceChildren();
  const top = el('div', 'httop'); top.append(el('div', 'dtitle', T('Sans terminal', 'Without a terminal')));
  if (canWrite) {
    const nb = el('button', 'primary', T('＋ Nouvelle tâche', '＋ New task')); nb.type = 'button';
    nb.title = T('Ouvre le formulaire « Nouvelle session » en mode sans terminal', 'Opens the "New session" form in the mode without a terminal');
    nb.onclick = () => openTaskForm(null, true); top.append(nb);
  }
  main.append(top, el('div', 'meta', T('Les tâches lancées à la demande : une consigne, un type qui fixe ce qu’elle peut faire, aucun onglet. Personne n’approuve rien en route ; une tâche qui bute s’arrête et le dit ici.', 'Tasks started on request: an instruction, a kind that sets what it may do, no tab. Nobody approves anything on the way; a task that gets stuck stops and says so here.')
    + (origins.length ? T(' Les passes des automatisations et les runs du lanceur se lisent ici aussi : un clic mène à leur détail, sur leur écran.', ' The passes of the automations and the runs of the launcher read here too: a click leads to their detail, on their own screen.') : '')));
  if (!D) { main.append(loader(null, true)); return; }
  if (htOwn && !htOwn.canRun && htOwn.why) main.append(el('div', 'banner', htOwn.why));
  // Filtre par origine : seulement quand il y en a plusieurs (un autre module allumé, ou une de ses lignes). Il se
  // combine au filtre par poste : chaque puce dit combien de lignes elle montre sous l'autre filtre.
  if (origins.length) {
    const bar = el('div', 'hthosts htorigins'); bar.setAttribute('role', 'radiogroup'); bar.setAttribute('aria-label', T('Origine', 'Origin'));
    bar.append(el('span', 'htflab', T('Origine', 'Origin')));
    const under = htShown(all, htPick);
    const chip = (pick, lab, n, tip) => {
      const b = el('button', 'quick' + (htOrigin === pick ? ' on' : ''), lab); b.type = 'button'; b.dataset.origin = pick || 'all'; b.append(el('span', 'n', n)); b.title = tip; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(htOrigin === pick));
      b.onclick = () => { htOrigin = pick; renderHeadless(true); }; bar.append(b);
    };
    const lab = { task: T('À la demande', 'On request'), auto: T('Automatisations', 'Automations'), run: T('Lanceur', 'Launcher') };
    const tip = { task: T('Seulement les tâches lancées à la demande, depuis le formulaire', 'Only the tasks started on request, from the form'), auto: T('Seulement les passes des automatisations', 'Only the passes of the automations'), run: T('Seulement les runs du lanceur', 'Only the runs of the launcher') };
    chip(null, T('Toutes', 'All'), under.length, T('Tout ce qui tourne sans terminal, des trois origines', 'Everything that runs without a terminal, from the three origins'));
    for (const o of origins) chip(o.origin, lab[o.origin], htByOrigin(under, o.origin).length, tip[o.origin]);
    main.append(bar);
  }
  // Filtre par poste : seulement quand il y en a plusieurs. Chaque puce dit combien de tâches ce poste montre.
  if (hosts.length > 1) {
    const bar = el('div', 'hthosts'); bar.setAttribute('role', 'radiogroup'); bar.setAttribute('aria-label', T('Poste', 'Machine'));
    if (origins.length) bar.append(el('span', 'htflab', T('Poste', 'Machine')));
    const under = htByOrigin(all, htOrigin), counted = htHostsOf(hosts, under);
    const chip = (pick, lab, n, tip, down) => {
      const b = el('button', 'quick' + (htPick === pick ? ' on' : '') + (down ? ' down' : ''), lab); b.type = 'button'; b.append(el('span', 'n', n)); b.title = tip; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(htPick === pick));
      b.onclick = () => { htPick = pick; renderHeadless(true); }; bar.append(b);
    };
    chip(null, T('Tous les postes', 'Every machine'), under.length, T('Les tâches de tous les postes lus', 'The tasks of every machine read'), false);
    for (const h of counted) chip(h.name, h.name ? '🖧 ' + h.name : T('Ce poste', 'This machine'), h.n,
      h.down ? T('« ' + h.name + ' » ne répond plus : son dernier relevé, il y a ' + ago(Date.now() - h.at), '"' + h.name + '" no longer answers: its last reading, ' + ago(Date.now() - h.at) + ' ago') : h.name ? T('Seulement les tâches du poste « ' + h.name + ' »', 'Only the tasks of machine "' + h.name + '"') : T('Seulement les tâches de ce poste', 'Only the tasks of this machine'), h.down);
    main.append(bar);
  }
  // Les compteurs : les lignes montrées sous les deux filtres, sans celles d'un poste qui ne répond plus ; leur survol
  // dit la répartition par origine (sans filtre par origine), puis par poste (sans filtre par poste).
  const shown = htByOrigin(htShown(all, htPick), htOrigin), S = htSections(shown), c = htCounts(htLive(shown), midnight());
  const spread = (htOrigin == null ? htOriginSpread(htLive(htShown(all, htPick)), midnight()) : [])
    .concat(htPick == null ? htSpread(htLive(htByOrigin(all, htOrigin)), midnight(), hosts) : []).join('\n');
  const tiles = el('div', 'tiles'), tile = (look, big, text) => { const x = el('div', 'tile ' + look); x.append(el('b', null, big), el('span', null, text)); if (spread) x.title = spread; tiles.append(x); };
  tile(c.running ? 'busy' : 'idle', c.running, T('en cours', 'running'));
  tile(c.failed ? 'waiting' : c.mine ? 'ask' : 'idle', c.mine, T('à toi', 'for you'));
  tile(c.today ? 'done' : 'idle', c.today, T(c.today > 1 ? 'finies aujourd’hui' : 'finie aujourd’hui', 'finished today'));
  if (c.scheduled) tile('idle', c.scheduled, T(c.scheduled > 1 ? 'programmées' : 'programmée', 'scheduled'));
  if (c.cost != null) tile('idle', htCost({ state: 'done', costUsd: c.cost }, LOCALE), T('coût du jour', 'cost today'));
  main.append(tiles);
  const narrow = typeof matchMedia === 'function' && matchMedia('(max-width: 820px)').matches;
  const section = (name, title, rows, empty, foot) => {
    const d = el('details', 'htsec ' + name);
    // « À toi » reste dépliée ; au téléphone, « Terminées » s'ouvre repliée. Un choix fait à la main est gardé.
    d.open = name === 'mine' ? true : htFolded.has(name) ? htFolded.get(name) : !(narrow && name === 'done');
    // La pastille compte comme les tuiles : sans les lignes grisées d'un poste qui ne répond plus, dites à part.
    const sm = el('summary', null, title), p = htPill(rows); sm.append(el('span', 'n', p.n));
    if (p.stale) { const x = el('span', 'nstale', T('+ ' + p.stale + ' d’un poste qui ne répond plus', '+ ' + p.stale + ' from a machine that no longer answers')); x.title = T('Dernier relevé d’un poste qui ne répond plus : ces lignes restent affichées, grisées, hors des compteurs.', 'Last reading of a machine that no longer answers: these rows stay shown, greyed, out of the figures.'); sm.append(x); }
    d.append(sm);
    if (name === 'mine') sm.onclick = e => e.preventDefault(); else d.ontoggle = () => htFolded.set(name, d.open);
    const box = el('div', 'htrows');
    if (rows.length) for (const t of rows) box.append(htRowEl(t, now)); else box.append(el('div', 'meta htnone', empty));
    if (foot) box.append(foot);
    d.append(box); main.append(d);
  };
  section('mine', T('À toi', 'For you'), S.mine, T('rien ne t’attend', 'nothing waits for you'));
  section('running', T('En cours', 'Running'), S.running, T('aucune tâche en cours', 'no task running'));
  section('scheduled', T('Programmées', 'Scheduled'), S.scheduled, T('aucune tâche programmée', 'no scheduled task'));
  const days = Math.round(htHours / 24), more = htHours < 720 ? el('button', 'quick htmore', T('Voir plus', 'Show more')) : null;
  if (more) { more.type = 'button'; more.title = T('Remonter plus loin : ' + (htHours < 168 ? '7 jours' : '30 jours'), 'Go further back: ' + (htHours < 168 ? '7 days' : '30 days')); more.onclick = () => { htHours = htHours < 168 ? 168 : 720; loadHeadless(true); }; }
  section('done', T('Terminées', 'Finished') + ' · ' + (htHours <= 48 ? '48 h' : days + T(' j', ' d')), S.done, T('aucune tâche terminée sur cette période', 'no finished task in this period'), more);
  main.scrollTop = keepScroll; htFocusBack(typing);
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
// « Vu » se voit au clic (ahead, app.js) : la tâche quitte « À toi » tout de suite. aheadTaskSeen est PURE (testée par
// server/test/ahead-page.test.ts) : un relevé de tâches + le geste → vrai s'il a dû le changer. Les tâches de la vue
// fusionnée sont celles des relevés reçus (htMerge ne les copie pas).
function aheadTaskSeen(d, id, now) {
  let changed = false;
  for (const t of (d && d.tasks) || []) if (t && t.id === id && !t.seenAt) { t.seenAt = now; changed = true; }
  return changed;
}
const htAhead = { marks: new Map(), state: () => htAll, draw: () => { htBadge(); renderList(); if (htMode) renderHeadless(); else renderDetail(); }, load: () => loadHeadless(true) };
function htSeen(t) {
  if (!canWrite) return false;
  const at = Date.now() - skew;
  // Le relevé d'un autre poste ne porte pas cette tâche : la marque y reste, elle attend celui du sien.
  return ahead('task:' + t.id, d => !((d && d.tasks) || []).some(x => x && x.id === t.id) || aheadTaskSeen(d, t.id, at), () => aheadSend(htApi(htHostOf(t), '/api/headless/seen'), { id: t.id }), null, htAhead);
}
// Une tâche programmée : l'annuler (elle ne partira pas), ou la faire partir sans attendre son heure. Annuler ne
// demande pas de confirmation : rien n'a tourné, et la tâche annulée reste dans « Terminées », d'où elle se relance.
function htCancel(t) { return htPost(t, 'cancel', T('tâche annulée — elle reste dans « Terminées », d’où elle se relance', 'task cancelled — it stays under "Finished", where it can be run again')); }
function htStartNow(t) { return htPost(t, 'launch', T('tâche lancée', 'task started')); }
// Arrêter la passe en cours d'un automate « prompt » de CE poste : même garde que pour une tâche, côté serveur
// (automations.ts, `stop`). Jamais vers un autre poste : les ordres d'un automate restent chez lui.
async function htStopPass(t) {
  if (!canWrite || t.machine || t.origin !== 'auto') return;
  if (!await ask(T('Arrêter cette passe ?\n\n', 'Stop this pass?\n\n') + t.kind + ' — ' + t.head + T('\n\nSon process est arrêté tout de suite. Ce qu’elle a déjà fait reste fait ; la passe suivante partira à son heure.', '\n\nIts process is stopped right away. What it already did stays done; the next pass will start at its time.'), T('Arrêter', 'Stop'), true)) return;
  let x; try { x = await postJson('/api/automations/stop', { id: t.auto }); } catch { x = { error: T('échec de la demande', 'request failed') }; }
  say(x && x.error ? T('refusé : ', 'refused: ') + x.error : T('arrêt demandé…', 'stop requested…'));
  await loadAutomations();
}
async function htResume(t) {
  const h = htHostOf(t), where = h ? T('sur le poste « ' + h + ' », là où elle a tourné', 'on machine "' + h + '", where it ran') : T('sur ce poste', 'on this machine');
  if (!await ask(T('Reprendre cette tâche dans un terminal ?\n\nSa conversation est rouverte dans un nouvel onglet (claude --resume), ' + where + ' : tu peux lui répondre ou la poursuivre. La tâche dira « reprise dans un terminal ».', 'Resume this task in a terminal?\n\nIts conversation is reopened in a new tab (claude --resume), ' + where + ': you can answer it or carry on. The task will read "resumed in a terminal".'), T('Reprendre', 'Resume'))) return;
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
let htPaste = null;       // texte à copier de la tâche affichée (draft.txt) : { id, at, text }, comme htReport
let htGoTo = null;        // où mener le détail une fois dessiné : 'report.md' ou 'draft.txt' (lien d'une ligne)
const htFileUrl = (t, name) => htApi(htHostOf(t), '/api/headless/file?id=' + encodeURIComponent(t.id) + '&name=' + encodeURIComponent(name));
async function htLoadReport(t) {
  const mine = htReport = { id: t.id, at: t.endedAt, text: null };
  let v = false; try { const r = await fetch(htFileUrl(t, 'report.md'), { cache:'no-store' }); if (r.ok) v = await r.text(); } catch { /* illisible */ }
  if (htReport === mine) { mine.text = v; if (detailKey === 'task:' + t.id) renderDetail(true); }
}
async function htLoadPaste(t) {
  const mine = htPaste = { id: t.id, at: t.endedAt, text: null };
  let v = false; try { const r = await fetch(htFileUrl(t, 'draft.txt'), { cache:'no-store' }); if (r.ok) v = (await r.text()).replace(/\n$/, ''); } catch { /* illisible */ }
  if (htPaste === mine) { mine.text = v; if (detailKey === 'task:' + t.id) renderDetail(true); }
}
// Le texte à copier d'une tâche : à part, avec « Copier ». Rien n'est envoyé nulle part : c'est à toi de le coller.
function htPasteBox(t) {
  if (!htPaste || htPaste.id !== t.id || htPaste.at !== t.endedAt) htLoadPaste(t);
  const p = htPaste && htPaste.id === t.id ? htPaste.text : null, box = el('div', 'htpaste'), top = el('div', 'htpastetop');
  top.append(el('b', null, T('📋 Texte à copier', '📋 Text to copy')), el('span', 'meta', T('rendu par la tâche pour être collé ailleurs — rien n’a été envoyé', 'returned by the task to be pasted elsewhere — nothing was sent')));
  if (typeof p === 'string') {
    const cp = el('button', 'primary', T('Copier', 'Copy')); cp.type = 'button'; cp.title = T('Copie ce texte dans le presse-papiers', 'Copies this text to the clipboard');
    cp.onclick = () => navigator.clipboard.writeText(p).then(() => say(T('texte copié', 'text copied')), () => say(T('copie refusée par le navigateur', 'copy refused by the browser')));
    top.append(cp);
  }
  box.append(top, p === null ? loader(T('texte…', 'text…')) : p === false ? el('div', 'empty', T('Texte illisible.', 'Text unreadable.')) : el('pre', 'lview htpastetext', p));
  return box;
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
function htCanBox(k, host) {
  const box = el('div', 'htcan');
  if (!k) { box.append(el('span', 'meta', host ? T('ce type n’est plus déclaré sur le poste « ' + host + ' »', 'this kind is no longer declared on machine "' + host + '"') : T('ce type n’est plus déclaré sur ce poste', 'this kind is no longer declared on this machine'))); return box; }
  const tl = el('div', 'httools');
  for (const x of k.tools || []) tl.append(el('code', null, x));
  if (!(k.tools || []).length) tl.append(el('span', 'meta', T('aucun outil annoncé', 'no tool announced')));
  box.append(tl);
  if (k.can) box.append(el('div', 'htcant', k.can));
  return box;
}
function renderTaskDetail(it, force) {
  const main = $('main'), t = it.task, now = Date.now() - skew, v = htView(t, now), H = htHostOf(t), V = htViewOf(H), K = V ? (V.kinds || []).find(k => k.id === (t.kind && t.kind.id)) || null : null;
  const at = launcherOff() ? null : htTicketAt(t, htRuns(), citedIds);
  const A = htAnswer(t, canWrite), F = it.resumed ? null : htFollow(t, canWrite), turns = htTurns(t);
  const sig = JSON.stringify([t.state, t.at, t.stopping, t.endedAt, t.seenAt, t.resumedAt, t.summary, t.question, t.error, t.files, t.created, t.links, t.costUsd, t.costFrom, at, it.resumed, canWrite, K, H, htDown(t), A, F, turns, htSending.has(t.id)]);
  if (detailKey !== it.key || force || (renderTaskDetail.sig !== sig && !htTyping())) {
    if (detailKey !== it.key) { htFile = null; htGoTo = null; }
    // La même tâche redessinée (son état a changé, son compte rendu vient d'être lu) : on reste où on lisait.
    const typing = detailKey === it.key ? htFocusKept() : null, keepScroll = detailKey === it.key ? main.scrollTop : 0;
    renderTaskDetail.sig = sig; detailKey = it.key; main.replaceChildren();
    const head = el('div'); head.id = 'head'; const body = el('div'); body.id = 'body'; main.append(head, body);
    // Elle bute sur une question : la question, et de quoi y répondre d'ici. Une question à laquelle on ne répond plus
    // (tâche reprise dans un terminal) reste lisible.
    if (A) { const q = el('div', 'rcard ask htaskcard'); q.append(el('div', 'rtitle', T('Elle bute sur une question', 'It is stuck on a question')), htAnswerBox(t, A, false)); body.append(q); }
    else if (t.question) { const q = el('div', 'rcard ask'); q.append(el('div', 'rtitle', T('Elle butait : ', 'It was stuck: ') + t.question), el('div', 'rline', t.state === 'resumed' ? T('Reprise dans un terminal : c’est là qu’on lui répond.', 'Resumed in a terminal: that is where it gets its answer.') : T('Cette question n’attend plus de réponse.', 'This question no longer waits for an answer.'))); body.append(q); }
    if (t.error) { const e = el('div', 'rcard waiting'); e.append(el('div', 'rtitle', T('Erreur', 'Error')), el('div', 'rline', t.error)); body.append(e); }
    // Programmée : quand elle part, et ce qui se passe si son poste ne lance pas à cette heure.
    if (t.state === 'scheduled') {
      const c = el('div', 'rcard idle htsched');
      c.append(el('div', 'rtitle', '🕗 ' + T('Programmée : elle part ', 'Scheduled: it starts ') + htWhen(t.at, now, LOCALE)),
        el('div', 'rline', T('Rien n’a été lancé. À son heure, ' + (H ? 'le poste « ' + H + ' »' : 'ce poste') + ' relit son type et la fait partir. S’il est éteint à ce moment, elle part à son retour, jusqu’à six heures après ; au-delà elle ne part pas et te le dit dans « À toi ».',
          'Nothing was started. At its time, ' + (H ? 'machine "' + H + '"' : 'this machine') + ' reads its kind again and starts it. If it is off at that moment, the task starts when it is back, up to six hours later; beyond that it does not start and tells you under "For you".')));
      body.append(c);
    }
    // Ce qu'elle rend, en tête : son résumé, ses liens (et où en est son ticket chez le lanceur), puis son texte à copier.
    const links = htLinkEls(t).concat(htExtraEls(t).filter(x => x.dataset.link !== 'paste')), left = htLeft(t);
    if (t.summary || links.length) {
      const card = el('div', 'rcard ' + v.look); if (t.summary) card.append(el('div', 'rtitle', t.summary));
      if (links.length) { const ll = el('div', 'htl2'); ll.append(...links); card.append(ll); }
      body.append(card);
    }
    if (left.paste) body.append(htPasteBox(t));
    // Finie : de quoi enchaîner, comme dans une session interactive (reprise dans un terminal : c'est déjà dit plus haut).
    if (F && (F.can || t.state !== 'resumed')) { const c = el('div', 'rcard idle htfollow'); c.append(el('div', 'rtitle', T('Enchaîner', 'Carry on')), htAnswerBox(t, F, false)); body.append(c); }
    body.append(el('h2', null, T('Consigne', 'Instruction')), el('pre', 'lview httext', t.text || ''));
    // L'historique des questions et réponses, dans l'ordre : ce que la tâche a demandé, ce qui lui a été répondu, quand, d'où.
    if (turns.length) {
      body.append(el('h2', null, T('Échanges', 'Exchanges')));
      const list = el('div', 'htturns'), when = v => (v ? new Date(v).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : '');
      turns.forEach((x, i) => {
        const row = el('div', 'htturn'), q = el('div', 'htq'), a = el('div', 'hta');
        // Une suite : elle ne demandait rien ; ce qui se lit est ce sur quoi elle avait fini.
        if (x.question) q.append(el('span', 'htqm', '❓ '), x.question); else q.append(x.after || T('(tour fini sans résumé)', '(turn ended without a summary)'));
        a.append(el('span', 'htqm', '↳ '), x.answer);
        row.append(el('div', 'meta', T('Tour ' + (i + 1), 'Turn ' + (i + 1)) + (when(x.askedAt) ? (x.question ? T(' · question posée le ', ' · question asked ') : T(' · fini le ', ' · ended ')) + when(x.askedAt) : '')), q, a,
          el('div', 'meta', [when(x.answeredAt) ? (x.question ? T('répondu le ', 'answered ') : T('écrit le ', 'written ')) + when(x.answeredAt) : null, x.by ? T('depuis ', 'from ') + htByText(x.by, !!H) : null].filter(Boolean).join(' · ')));
        list.append(row);
      });
      body.append(list);
    }
    const dl = el('dl', 'htfacts'), fact = (k, x) => { const dd = el('dd'); dd.append(x); dl.append(el('dt', null, k), dd); };
    fact(T('Type', 'Kind'), v.kind);
    if (typeof t.at === 'number' && t.at > 0) fact(t.state === 'scheduled' ? T('Prévue', 'Planned') : T('Était prévue', 'Was planned'), new Date(t.at).toLocaleString(LOCALE, { weekday:'long', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }));
    if (H) fact(T('Poste', 'Machine'), htHostEl(t));
    fact(T('Ce type peut', 'This kind may'), htCanBox(K, H));
    fact(T('Dossier', 'Folder'), t.cwd || '—');
    if (t.from) fact(T('Partie de', 'Started from'), T('une copie de la conversation « ', 'a copy of the conversation "') + (t.from.title || t.from.id) + T(' »', '"') + (typeof t.costUsd === 'number' && typeof t.from.costUsd !== 'number' ? T(' — son coût, inconnu au départ, est compté avec celui de la tâche', ' — its cost, unknown at the start, is counted with that of the task') : ''));
    if (t.model) fact(T('Modèle', 'Model'), t.model);
    fact(t.state === 'scheduled' || t.state === 'cancelled' || (t.state === 'nostart' && t.at) ? T('Demandée par', 'Asked by') : T('Lancée par', 'Started by'), htByText(t.by, !!H));
    if (t.denials) fact(T('Refus', 'Denials'), T(t.denials + (t.denials > 1 ? ' outils refusés' : ' outil refusé') + ' en route : le type, ou son mode de permission, ne les permet pas', t.denials + ' tool call(s) denied on the way: the kind, or its permission mode, does not allow them'));
    if (t.notify) fact(T('Avis', 'Notice'), T('prévient à la fin', 'notifies at the end'));
    // Un coût qui n'est pas celui de la réponse finale se dit : lu dans le transcript, ou inconnu.
    if (t.costFrom === 'turns' && typeof t.costUsd === 'number') fact(T('Coût', 'Cost'), htCost(t, LOCALE) + T(' — celui des tours d’avant : le dernier tour a fini sans coût lisible', ' — that of the earlier turns: the last turn ended with no readable cost'));
    else if (turns.length && typeof t.costUsd === 'number' && t.state !== 'running') fact(T('Coût', 'Cost'), htCost(t, LOCALE) + T(' — toute la session, ' + (turns.length + 1) + ' tours', ' — the whole session, ' + (turns.length + 1) + ' turns'));
    else if (t.costFrom === 'transcript' && typeof t.costUsd === 'number') fact(T('Coût', 'Cost'), htCost(t, LOCALE) + T(' — dernier relevé du transcript : la tâche n’a pas rendu de réponse finale, la fin peut y manquer', ' — last record of the transcript: the task returned no final answer, the end may be missing'));
    else if (htCost(t, LOCALE) && typeof t.costUsd !== 'number') fact(T('Coût', 'Cost'), T('inconnu : la tâche a fini sans réponse finale, et son transcript ne porte aucun relevé de coût', 'unknown: the task ended without a final answer, and its transcript holds no cost record'));
    body.append(dl);
    if (left.report) {
      if (!htReport || htReport.id !== t.id || htReport.at !== t.endedAt) htLoadReport(t);
      body.append(el('h2', null, T('Compte rendu', 'Report')));
      const r = htReport && htReport.id === t.id ? htReport.text : null;
      if (r === null) body.append(loader(T('compte rendu…', 'report…'))); else if (r === false) body.append(el('div', 'empty', T('Compte rendu illisible.', 'Report unreadable.')));
      else { const w = el('div', 'htreport'); w.append(mdRender({ t: r })); body.append(w); }
    }
    const others = left.others;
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
    else body.append(el('div', 'empty', t.state === 'scheduled' ? T('Cette tâche n’est pas encore partie : sa conversation se lira ici.', 'This task has not started yet: its conversation will read here.')
      : t.state === 'cancelled' ? T('Cette tâche a été annulée avant son heure : il n’y a pas de conversation.', 'This task was cancelled before its time: there is no conversation.')
      : T('Cette tâche n’est jamais partie : il n’y a pas de conversation.', 'This task never started: there is no conversation.')));
    main.scrollTop = keepScroll;
    if (htGoTo) { const x = body.querySelector(htGoTo === 'draft.txt' ? '.htpaste' : '.htreport'); if (x) { htGoTo = null; x.scrollIntoView({ block: 'nearest' }); } }
    htFocusBack(typing);
  }
  const head = $('head'); head.replaceChildren(); head.className = v.look;
  const back = el('button', 'quick htback', T('← Sans terminal', '← Without a terminal')); back.type = 'button'; back.onclick = () => openTaskRow(t.id);
  back.title = T('Revenir à l’écran « Sans terminal », sur la ligne de cette tâche', 'Back to the "Without a terminal" screen, on the row of this task');
  head.append(back, el('div', 'dtitle', v.kind + (v.head ? ' · ' + v.head : '')));
  const chip = el('span', 'chip'); chip.append(el('span', 'dot'), v.mark + ' ' + v.word + (t.state === 'scheduled' ? ' · ' + htWhen(t.at, now, LOCALE) : it.running ? T(' · depuis ', ' · for ') + v.span : t.endedAt ? T(' · il y a ' + ago(now - t.endedAt), ' · ' + ago(now - t.endedAt) + ' ago') : ''));
  head.append(chip);
  { const h = htHostEl(t); if (h) head.append(h); }
  if (it.model) head.append(modelBadge(it.model));
  if (it.tokens) head.append(el('span', 'tok', T('  ·  contexte ', '  ·  context ')), ctxGauge(it.tokens));
  const live = it.running ? (v.apiError ? '⛔ ' + blockedLabel(v.apiError) : v.text) : '';
  if (live) head.append(el('div', 'meta htlive' + (v.apiError ? ' bad' : ''), live));
  head.append(el('div', 'meta', [(t.state === 'scheduled' ? T('demandée le ', 'asked ') : t.state === 'cancelled' ? T('annulée le ', 'cancelled ') : t.state === 'nostart' && t.at ? T('pas partie le ', 'did not start ') : T('lancée le ', 'started ')) + new Date(t.startedAt).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }), it.running ? null : v.span, htCost(t, LOCALE), v.by, t.id].filter(Boolean).join(' · ')));
  if (t.state === 'resumed') head.append(el('div', 'banner', it.resumed ? T('Reprise dans un terminal : la conversation continue dans la session ouverte du même identifiant.', 'Resumed in a terminal: the conversation carries on in the open session of the same id.') : T('Reprise dans un terminal ; cette session est fermée depuis. « Reprendre dans un terminal » la rouvre.', 'Resumed in a terminal; that session has been closed since. "Resume in a terminal" reopens it.')));
  const actions = el('div', 'actions'); actions.append(...htActEls(t, false)); head.append(actions);
}

// ── Formulaire « Nouvelle session », mode sans terminal ──────────────────────────────────────────────────────────────
// Un choix en tête du formulaire : « Dans un terminal | Sans terminal », montré quand un poste au moins a le module,
// retenu d'une fois sur l'autre (par poste, dans ce navigateur). Sans terminal : le poste (celui-ci et chaque autre qui
// répond), puis CE QUE CE POSTE PROPOSE — ses types, ceux que son réglage a refusés, ses dossiers, et s'il lance —, la
// consigne, le modèle, « me prévenir », et ce que le type peut faire ; rien de ce qui ne vaut que pour un terminal
// (branche, session source, tags, classe de tâche). Les pièces jointes sont celles du formulaire d'un terminal (zone
// « new ») : elles suivent d'un mode à l'autre. Un poste sans le module, ou d'une version plus
// ancienne, est listé « non proposé sur ce poste » : ce n'est pas une erreur.
let htNew = false;        // le formulaire ouvert est en mode sans terminal
let htWant = null;        // ce que le prochain formulaire doit porter : { form, back } (« ＋ Nouvelle tâche », « Relancer »)
let htForm = null;        // le formulaire affiché : { host, kind, text, cwd, model, notify, lines, later, when, error, back }
let htDirs = null;        // dossiers proposés par le poste du formulaire : { host, list } — list nul : en route
const htKeptKey = host => 'cc.newmode' + (host ? ':' + host : '');
const htKept = host => { try { return localStorage.getItem(htKeptKey(host)) || ''; } catch { return ''; } };
const htKeep = (host, on) => { try { if (on) localStorage.setItem(htKeptKey(host), 'headless'); else localStorage.removeItem(htKeptKey(host)); } catch {} };
const htKeptKind = () => { try { return localStorage.getItem('cc.htkind') || ''; } catch { return ''; } };
// Les types proposés par un poste, et ceux que son réglage a refusés : lus chez lui.
const htKinds = host => { const v = htViewOf(host); return v ? v.kinds || [] : []; };
const htRefused = host => { const v = htViewOf(host); return v ? v.refused || [] : []; };
// Appelé par openNew : dans quel mode s'ouvre le formulaire, et avec quoi. Le poste : celui demandé s'il propose des
// tâches ; sinon, quand aucun n'est demandé (ou sur « ＋ Nouvelle tâche », « Relancer »), le premier qui en propose.
// Un brouillon garde le sien, même s'il ne répond plus : le formulaire le dit.
function htNewInit(fork, prefill, cwd, host) {
  const want = htWant; htWant = null; htForm = null;
  const d = prefill && prefill.draft ? prefill.draft : null;
  const asked = want && want.form && want.form.host ? want.form.host : host || '';
  // Copie d'une conversation : seulement sur le poste qui la porte, même s'il ne répond plus — le formulaire le dit.
  const copied = want && want.form && want.form.from ? want.form.from : null;
  const target = copied || htOffered(asked) ? asked : !host || want ? htFirst() : null;
  htNew = newFormMode(d ? htFirst() !== null : target !== null, fork, prefill, cwd, want, htKept(host));
  const f = want && want.form ? want.form : d ? { kind: d.kind || '', text: d.prompt || '', cwd: d.cwd || '', model: d.model || '', notify: !!d.notify, lines: !!d.lines } : null;
  // Le dossier d'une tâche relancée ne vaut que sur son poste.
  const moved = !!(want && want.form) && (want.form.host || '') !== (target || '');
  htForm = htNew ? { host: d ? d.host || '' : target || '', kind: f ? f.kind : htKeptKind(), text: f ? f.text : '', cwd: f && !moved ? f.cwd : '', model: f ? f.model : '', notify: f ? !!f.notify : false, lines: f ? !!f.lines : false, later: false, when: '', error: '', back: !!(want && want.back), from: copied } : null;
  htDirs = null;
}
const htNewOn = () => htNew && !!htForm;
// « ＋ Nouvelle tâche » et « Relancer » : le formulaire, en mode sans terminal. `back` : revenir à l'écran après le lancement.
function openTaskForm(form, back) { if (headlessOff()) return; htWant = { form: form || null, back: !!back }; openNew(); }
// « Continuer sans terminal » d'un run : offert quand le poste du lanceur propose des tâches.
const htCopyOn = host => !headlessOff() && htOffered(host);
function openTaskCopy(it) { const r = it.run || {}, f = htCopyForm(it, launcherHost(data), (r.hd ? refOf(r.hd) + ' · ' : '') + (r.phase || 'run')); if (f) openTaskForm(f, false); else say(T('la conversation de ce run ne peut pas être copiée', 'the conversation of this run cannot be copied')); }
// Le choix du mode, en tête du formulaire. Absent quand aucun poste ne propose de tâche, ou pour une session source
// (sa conversation se copie dans un terminal). En mode sans terminal il reste toujours : c'est par lui qu'on en sort.
function htModeBar() {
  if (headlessOff() || newFork || (htForm && htForm.from)) return null;
  const bar = el('div', 'htmode'); bar.id = 'nf-mode'; bar.setAttribute('role', 'radiogroup'); bar.setAttribute('aria-label', T('Mode de la session', 'Mode of the session'));
  bar.hidden = !htNew && htFirst() === null;
  for (const [on, lab, tip] of [[false, T('Dans un terminal', 'In a terminal'), T('Une session interactive, dans un onglet de terminal : tu la suis et tu lui réponds', 'An interactive session, in a terminal tab: you follow it and answer it')],
    [true, T('Sans terminal', 'Without a terminal'), T('Une tâche sans onglet : une consigne, un type qui fixe ses droits, un compte rendu à la fin', 'A task without a tab: an instruction, a kind that sets its rights, a report at the end')]]) {
    const b = el('button', htNew === on ? 'sel' : null, lab); b.type = 'button'; b.title = tip; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(htNew === on));
    b.onclick = () => htSetMode(on); bar.append(b);
  }
  return bar;
}
// Le poste du formulaire a changé : le choix du mode reste offert tant qu'un poste propose des tâches.
function htModeSync() { const b = $('nf-mode'); if (b) b.hidden = !htNew && htFirst() === null; }
function htSetMode(on) {
  if (on === htNew || launching) return;
  if (htNew) htFormRead();
  const pr = $('nf-prompt'), text = htNew && htForm ? htForm.text : pr ? pr.value : '', cw = $('nf-cwd');
  htKeep(newHost, on);
  if (on) {
    // Le poste déjà choisi s'il propose des tâches (son dossier vaut encore), sinon le premier qui en propose.
    const host = htOffered(newHost) ? newHost || '' : htFirst() || '';
    htForm = { host, kind: htKeptKind(), text, cwd: cw && !cw.disabled && host === (newHost || '') ? cw.value : '', model: '', notify: false, lines: false, later: false, when: '', error: '', back: false };
    htNew = true; htDirs = null; renderDetail(true);
  } else {
    // Le formulaire d'un terminal s'ouvre sur le poste choisi ici, s'il répond.
    const c = htForm ? htChoices().find(x => x.host === htForm.host) : null; if (c && c.ok) newHost = c.host;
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
  const ln = $('nf-lines'), wh = $('nf-when');
  if (ln) F.lines = ln.checked;
  if (wh) F.when = wh.value;
}
// Ce que le formulaire lancerait : le nombre de tâches (lignes, case cochée) et si une heure est demandée. `L` : ce
// que le poste sait faire (`later` de sa vue) ; null : ni l'un ni l'autre n'y est proposé.
function htFormPlan(F, L) {
  const many = !!(L && F.lines), n = many ? htLines(F.text, L.maxTasks).lines.length : 1;
  return { many, n, later: !!(L && F.later) };
}
// Le bouton et le compte de lignes suivent la saisie, sans redessiner le formulaire.
function htFormLive() {
  const F = htForm; if (!F) return;
  htFormRead();
  const v = htViewOf(F.host), L = v && v.later ? v.later : null, P = htFormPlan(F, L), go = $('nf-go'), ct = $('nf-linesn');
  if (go) go.textContent = htGoLabel(P.n, P.later);
  if (ct) { const x = P.many ? htLines(F.text, L.maxTasks) : null; ct.textContent = x ? (x.lines.length ? T(' — ' + x.lines.length + (x.lines.length > 1 ? ' tâches' : ' tâche'), ' — ' + x.lines.length + ' task(s)') : '') + (x.lines.length > L.maxTasks ? T(' : ' + L.maxTasks + ' au plus', ': ' + L.maxTasks + ' at most') : '') : ''; ct.classList.toggle('warn', !!x && x.lines.length > L.maxTasks); }
}
async function htLoadDirs(host) {
  const mine = htDirs = { host, list: null };
  let list = []; try { const r = await (await fetch(htApi(host, '/api/folders'), { cache:'no-store' })).json(); list = r.folders || []; } catch { /* aucun dossier proposé */ }
  if (htDirs !== mine) return;
  mine.list = list;
  if (newMode && htNewOn() && htForm.host === host && $('nf-kinds')) { htFormRead(); renderDetail(true); }
}
// Ce dont dépend le formulaire hors de ses champs : son poste répond-il, propose-t-il des tâches, sa vue est-elle lue,
// lance-t-il, quels types. Redessiné quand cela change (htAdopt).
function htFormSig() {
  const F = htForm; if (!F) return '';
  const v = htViewOf(F.host);
  return JSON.stringify([htChoices(), v ? [v.canRun, v.why, !!v.copy, (v.kinds || []).map(k => k.id), (v.refused || []).length, !!v.attach] : null]);
}
function htRenderNew() {
  detailKey = '__new__'; const main = $('main'), F = htForm, draft = newPrefill && newPrefill.draft;
  htRenderNew.sig = htFormSig();
  const focus = document.activeElement && document.activeElement.id === 'nf-prompt' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  main.replaceChildren();
  main.append(el('div', 'dtitle', draft ? T('Brouillon — ', 'Draft — ') + newPrefill.title : T('Nouvelle tâche sans terminal', 'New task without a terminal')),
    el('div', 'meta', (draft ? T('Enregistré il y a ' + ago(Date.now() - draft.updatedAt) + '. ', 'Saved ' + ago(Date.now() - draft.updatedAt) + ' ago. ') : '') + T('Part tout de suite, ou à l’heure choisie, sans onglet de terminal. Personne n’approuve rien en route : le type choisi fixe ce qu’elle peut faire. Elle se suit sur l’écran « Sans terminal ».', 'Starts right away, or at the chosen time, with no terminal tab. Nobody approves anything on the way: the chosen kind sets what it may do. Follow it on the "Without a terminal" screen.')));
  const mb = htModeBar(); if (mb) main.append(mb);
  const f = el('div'); f.id = 'newform'; f.classList.add('htform');
  // Poste : celui-ci, et chaque autre poste qui répond. Tout ce qui suit est ce que LE POSTE CHOISI propose.
  const choices = htChoices(), C = choices.find(c => c.host === F.host) || { host: F.host, ok: false, offered: false };
  const named = F.host ? T('le poste « ' + F.host + ' »', 'machine "' + F.host + '"') : T('ce poste', 'this machine');
  const src = F.from || null;
  const hostWhy = !C.ok ? T('« ' + F.host + ' » ne répond pas', '"' + F.host + '" does not answer') : !C.offered ? T('les tâches sans terminal ne sont pas proposées sur ' + named, 'tasks without a terminal are not offered on ' + named) : '';
  if (src) f.append(el('label', null, T('Conversation', 'Conversation')), el('div', null, src.title || src.id), el('div', 'hint', T('La tâche part d’une copie de cette conversation' + (F.host ? ', sur ' + named : '') + ' : elle en garde tout le contexte, l’originale reste intacte.', 'The task starts from a copy of this conversation' + (F.host ? ', on ' + named : '') + ': it keeps all its context, the original stays untouched.')));
  if (choices.length > 1 && !src) {
    const hs = el('select'); hs.id = 'nf-host';
    const now = (data && data.now) || Date.now();
    for (const c of choices) {
      const o = el('option', null, hostLabel(c.host ? '🖧 ' + c.host : T('Ce poste', 'This machine'), c.ok ? hostQuota(c.host ? hostOf({ machine: c.host }, data).quota : data && data.quota, now) : '')
        + (!c.ok ? T('   ·   ne répond pas', '   ·   does not answer') : !c.offered ? T('   ·   non proposé sur ce poste', '   ·   not offered on this machine') : ''));
      o.value = c.host; o.disabled = !c.offered && c.host !== F.host; hs.append(o);
    }
    hs.value = F.host;
    hs.title = T('Le poste où la tâche tourne : ses types, ses dossiers, son compte et son quota. Le pourcentage est la part du quota hebdomadaire déjà consommée par le compte connecté là-bas.', 'The machine where the task runs: its kinds, its folders, its account and its quota. The percentage is the share of the weekly quota already used by the account signed in there.');
    hs.onchange = () => { htFormRead(); F.host = hs.value; F.cwd = ''; F.model = ''; F.error = ''; htDirs = null; renderDetail(true); if (htOffered(F.host) && !htBusy.has(F.host)) loadHeadless(true); };
    f.append(el('label', null, T('Poste', 'Machine')), hs);
    if (F.host && !hostWhy) f.append(el('div', 'hint', T('Sur un autre poste : la tâche tourne LÀ-BAS, sous un type que ce poste déclare, dans un dossier qu’il propose, avec son compte et son quota. Elle se suit d’ici ; le brouillon reste sur ce poste-ci.', 'On another machine: the task runs THERE, under a kind that machine declares, in a folder it offers, with its account and its quota. Follow it from here; the draft stays on this machine.')));
  }
  const D = hostWhy ? null : htViewOf(F.host);
  if (!hostWhy && !D) {            // poste qui propose des tâches, pas encore lu : ses types arrivent
    main.append(f, loader(T('types de tâche…', 'task kinds…'), true)); if (!htBusy.has(F.host)) loadHeadless(true); return;
  }
  // Copie : un type au dossier fixe ne peut pas la prendre, elle tourne dans celui de la conversation.
  const kinds = D ? htKinds(F.host).filter(k => !src || k.cwdChoice) : [], K = htKindPick(kinds, F.kind); if (K) F.kind = K.id;
  // Types, en puces : icône et libellé. Les types refusés à la lecture du réglage se lisent dessous, discrètement.
  const kb = el('div', 'htkinds'); kb.id = 'nf-kinds'; kb.setAttribute('role', 'radiogroup'); kb.setAttribute('aria-label', T('Type de tâche', 'Kind of task'));
  for (const k of kinds) {
    const b = el('button', K && k.id === K.id ? 'sel' : null, (k.icon ? k.icon + ' ' : '') + k.label); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(!!K && k.id === K.id));
    b.title = [k.can, (k.tools || []).join('\n')].filter(Boolean).join('\n\n');
    b.onclick = () => { htFormRead(); F.kind = k.id; F.model = ''; F.error = ''; try { localStorage.setItem('cc.htkind', k.id); } catch {} renderDetail(true); };
    kb.append(b);
  }
  if (!kinds.length) kb.append(el('span', 'meta', hostWhy || T('aucun type de tâche proposé sur ' + named, 'no kind of task offered on ' + named)));
  f.append(el('label', null, T('Type', 'Kind')), kb);
  const ref = htRefused(F.host);
  if (ref.length) { const h = el('div', 'hint htrefused'); h.append(T('Types écartés à la lecture du réglage : ', 'Kinds set aside when the setting was read: ')); ref.forEach((r, i) => { const x = el('span', null, (i ? ' ; ' : '') + r.id + ' — ' + r.why); h.append(x); }); f.append(h); }
  const pr = el('textarea'); pr.id = 'nf-prompt'; pr.maxLength = 20000; pr.spellcheck = true; pr.value = F.text; pr.rows = 6;
  pr.placeholder = T('Ce que la tâche doit faire, en entier : personne ne lui répondra en route', 'What the task must do, in full: nobody will answer it on the way');
  f.append(el('label', null, T('Consigne', 'Instruction')), pr);
  const att = () => { if (D && D.attach) f.append(el('label', null, T('Pièces jointes', 'Attachments')), attachBar('new')); else if (D) f.append(el('div', 'hint', T('Pas de pièce jointe : ' + named + ' n’est pas encore à jour, ses tâches ne sauraient pas les lire.', 'No attachments: ' + named + ' is not up to date yet, its tasks could not read them.'))); };
  // Plusieurs d'un coup, et plus tard : seulement sur un poste qui dit les connaître (`later` de sa vue).
  const L = D && D.later && !src ? D.later : null;
  if (!L) { F.lines = false; F.later = false; }
  if (L) {
    const ll = el('label', 'hint htnotify htlines'), lc = el('input'); lc.type = 'checkbox'; lc.id = 'nf-lines'; lc.checked = !!F.lines;
    const ln = el('span', 'htlinesn'); ln.id = 'nf-linesn';
    ll.append(lc, el('span', null, T(' Une tâche par ligne', ' One task per line')), ln);
    ll.title = T('Cochée : chaque ligne non vide de la consigne devient une tâche — même type, même dossier, même modèle, même poste. ' + L.maxTasks + ' au plus ; au-delà rien ne part.', 'Ticked: each non-empty line of the instruction becomes a task — same kind, same folder, same model, same machine. ' + L.maxTasks + ' at most; beyond that nothing starts.');
    lc.onchange = () => { htFormLive(); pr.placeholder = lc.checked ? T('Une consigne par ligne : chacune devient une tâche, lancée à part', 'One instruction per line: each becomes a task, started on its own') : T('Ce que la tâche doit faire, en entier : personne ne lui répondra en route', 'What the task must do, in full: nobody will answer it on the way'); };
    if (F.lines) pr.placeholder = T('Une consigne par ligne : chacune devient une tâche, lancée à part', 'One instruction per line: each becomes a task, started on its own');
    pr.addEventListener('input', htFormLive);
    f.append(ll);
  }
  att();
  if (K && K.cwdChoice && !src) {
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
      const want = (F.cwd || (K.builtin && !F.host ? localStorage.getItem('cc.newcwd') || '' : '')).replace(/[\\/]+$/, '').toLowerCase();
      const same = [...cw.options].find(o => !o.disabled && o.value.toLowerCase() === want);
      if (same) cw.value = same.value; else if (K.builtin) { const first = [...cw.options].find(o => !o.disabled); if (first) cw.value = first.value; }
      if (!cw.options.length) { cw.append(el('option', null, T('aucun dossier proposé', 'no folder offered'))); cw.disabled = true; }
      else if (![...cw.options].some(o => !o.disabled)) { const o = el('option', null, T('— aucun dossier approuvé dans Claude Code —', '— no folder trusted in Claude Code —')); o.value = ''; cw.prepend(o); cw.value = ''; }
    }
    f.append(el('label', null, T('Dossier', 'Folder')), cw, el('div', 'hint', T('Les dossiers que « Nouvelle session » propose' + (F.host ? ' sur ce poste-là' : '') + '. Un dossier pas encore approuvé dans Claude Code n’est pas pris : ouvre-y d’abord une session dans un terminal.', 'The folders "New session" offers. A folder not trusted in Claude Code yet is not taken: open a session in a terminal there first.')));
  }
  const mo = el('select'); mo.id = 'nf-model';
  { const o = el('option', null, T('Celui du type', 'The one of the kind') + (K && K.model ? ' — ' + K.model : T(' — par défaut du poste', ' — default of the machine'))); o.value = ''; mo.append(o); }
  for (const e of (ui().models || []).filter(e => e.offer !== false && e.match)) { const o = el('option', null, e.label || e.match); o.value = e.match; mo.append(o); }
  if (F.model && ![...mo.options].some(o => o.value === F.model)) { const o = el('option', null, F.model); o.value = F.model; mo.append(o); }
  mo.value = F.model || '';
  f.append(el('label', null, T('Modèle', 'Model')), mo);
  if (K) f.append(el('label', null, T('Ce type peut', 'This kind may')), htCanBox(K, F.host));
  if (L) {
    // Quand : maintenant, ou une date et une heure (heure de ce navigateur), dans les jours que le poste accepte.
    const wb = el('div', 'htwhen'), now = Date.now(), days = Math.round(L.maxMs / 86400000);
    const pick = el('span', 'htkinds'); pick.setAttribute('role', 'radiogroup'); pick.setAttribute('aria-label', T('Quand', 'When'));
    for (const [on, lab] of [[false, T('Maintenant', 'Now')], [true, T('Plus tard', 'Later')]]) {
      const b = el('button', !!F.later === on ? 'sel' : null, lab); b.type = 'button'; b.dataset.when = on ? 'later' : 'now'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(!!F.later === on));
      b.onclick = () => { htFormRead(); F.later = on; F.error = ''; if (on && !F.when) F.when = htWhenValue(Math.ceil((Date.now() + 3600000) / 900000) * 900000); renderDetail(true); };
      pick.append(b);
    }
    wb.append(pick);
    if (F.later) {
      const wi = el('input'); wi.type = 'datetime-local'; wi.id = 'nf-when'; wi.value = F.when || ''; wi.min = htWhenValue(now); wi.max = htWhenValue(now + L.maxMs);
      wi.oninput = () => htFormError('');
      wi.title = T('Date et heure de lancement, à l’heure de ce navigateur', 'Start date and time, in this browser’s time');
      wb.append(wi);
    }
    f.append(el('label', null, T('Quand', 'When')), wb);
    if (F.later) f.append(el('div', 'hint', T('Dans les ' + days + ' jours. La tâche attend dans « Programmées », d’où elle s’annule. ' + (F.host ? 'Le poste « ' + F.host + ' »' : 'Ce poste') + ' la lance à cette heure, avec le type tel qu’il sera alors ; éteint à ce moment, il la lance à son retour jusqu’à six heures après — au-delà elle ne part pas et te le dit.',
      'Within ' + days + ' days. The task waits under "Scheduled", where it can be cancelled. ' + (F.host ? 'Machine "' + F.host + '"' : 'This machine') + ' starts it at that time, with the kind as it will be then; if it is off at that moment it starts the task when it is back, up to six hours later — beyond that the task does not start and tells you.')));
  }
  const nl = el('label', 'hint htnotify'), nc = el('input'); nc.type = 'checkbox'; nc.id = 'nf-notify'; nc.checked = !!F.notify;
  nl.append(nc, el('span', null, T(' 🔔 Me prévenir à la fin', ' 🔔 Notify me at the end')));
  nl.title = T('Une tâche qui échoue ou qui bute prévient toujours. Cochée : elle prévient aussi quand elle finit sans rien à signaler.', 'A task that fails or gets stuck always notifies. Ticked: it also notifies when it ends with nothing to report.');
  f.append(nl);
  const err = el('div', 'hint warn'); err.id = 'nf-err'; err.textContent = F.error || ''; err.hidden = !F.error; f.append(err);
  const P = htFormPlan(F, L);
  const go = el('button', 'primary', htGoLabel(P.n, P.later)); go.id = 'nf-go'; go.type = 'button'; go.onclick = () => htLaunch();
  const why = !canWrite ? T('lecture seule à distance', 'read-only remotely') : hostWhy ? hostWhy : !D.canRun ? D.why || T('ce serveur ne lance pas de tâche', 'this server starts no task') : src && !D.copy ? T(named + ' n’est pas encore à jour : il ne sait pas partir d’une conversation', named + ' is not up to date yet: it cannot start from a conversation') : !K ? T('aucun type de tâche proposé', 'no kind of task offered') : '';
  go.disabled = !!why; go.title = why || (P.later ? T('Programme la tâche : elle part à l’heure choisie  ( Ctrl+Entrée )', 'Schedules the task: it starts at the chosen time  ( Ctrl+Enter )') : T('Lance la tâche tout de suite  ( Ctrl+Entrée )', 'Starts the task right away  ( Ctrl+Enter )'));
  const save = el('button', null, draft ? T('💾 Mettre à jour le brouillon', '💾 Update the draft') : T('💾 Enregistrer en brouillon', '💾 Save as draft')); save.id = 'nf-save'; save.type = 'button';
  save.title = T('Garder ce formulaire sans lancer la tâche : il t’attend en tête de liste, avec son mode et son type  ( Ctrl+S )', 'Keep this form without starting the task: it waits at the top of the list, with its mode and its kind  ( Ctrl+S )');
  save.onclick = () => htSaveDraft();
  const cancel = el('button', null, draft ? T('Fermer', 'Close') : T('Annuler', 'Cancel')); cancel.type = 'button'; cancel.onclick = () => htFormClose();
  const acts = el('div', 'actions'); acts.append(go, ...(src ? [] : [save]), cancel);
  if (draft) { const del = el('button', 'danger', T('Supprimer le brouillon', 'Delete the draft')); del.type = 'button'; del.onclick = () => deleteDraft(); acts.append(del); }
  f.append(acts);
  if (why) f.append(el('div', 'hint warn htwhy', T('« Lancer » est désactivé : ', '"Launch" is disabled: ') + why));
  f.append(el('div', 'hint', src ? T('Ctrl+Entrée lance · Échap annule', 'Ctrl+Enter launches · Esc cancels') : T('Ctrl+Entrée lance · Ctrl+S enregistre en brouillon · Échap annule', 'Ctrl+Enter launches · Ctrl+S saves as draft · Esc cancels')));
  main.append(f);
  if (L) htFormLive();
  pr.focus(); if (focus) { try { pr.setSelectionRange(focus[0], focus[1]); } catch {} }
}
// Ferme le formulaire : retour à l'écran « Sans terminal » quand on en vient.
function htFormClose() { const back = htForm && htForm.back; htNew = false; htForm = null; if (back) { newPrefill = null; openHeadless(); } else closeNew(); }
function htFormError(text) { if (htForm) htForm.error = text; const e = $('nf-err'); if (e) { e.textContent = text; e.hidden = !text; } }
async function htLaunch() {
  const F = htForm, D = F && htOffered(F.host) ? htViewOf(F.host) : null; if (!F || !D || launching) return;
  htFormRead();
  if (!canWrite) return htFormError(T('lecture seule à distance', 'read-only remotely'));
  if (!D.canRun) return htFormError(D.why || T('ce serveur ne lance pas de tâche', 'this server starts no task'));
  if (F.from && !D.copy) return htFormError(T('ce poste n’est pas encore à jour : il ne sait pas partir d’une conversation', 'this machine is not up to date yet: it cannot start from a conversation'));
  const K = htKindPick(htKinds(F.host).filter(k => !F.from || k.cwdChoice), F.kind); if (!K) return htFormError(T('aucun type de tâche proposé', 'no kind of task offered'));
  if (!F.text.trim()) { htFormError(T('consigne vide', 'empty instruction')); const p = $('nf-prompt'); if (p) p.focus(); return; }
  if (attBusy('new')) return htFormError(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  if (attKept('new').length && !D.attach) return htFormError(T('ce poste n’est pas encore à jour : ses tâches ne lisent pas les pièces jointes', 'this machine is not up to date yet: its tasks cannot read attachments'));
  // Plusieurs d'un coup, plus tard : contrôlés ici d'abord (le serveur du poste les recontrôle, et c'est lui qui fait foi).
  const L = F.from ? null : D.later || null, P = htFormPlan(F, L);
  let texts = null, at = null;
  if (P.many) { const x = htLines(F.text, L.maxTasks); if (x.error) return htFormError(x.error); texts = x.lines; }
  if (P.later) { const w = htWhenRead(F.when, Date.now(), L.maxMs); if (w.error) { htFormError(w.error); const i = $('nf-when'); if (i) i.focus(); return; } at = w.at; }
  const draft = newPrefill && newPrefill.draft, go = $('nf-go');
  launching = true; htFormError(''); if (go) { go.disabled = true; go.classList.add('sending'); }
  let r = null, fail = '';
  // Les pièces sont citées à la fin de la consigne — de chacune, quand chaque ligne est une tâche.
  const refs = await farAttach({ machine: F.host }, attKept('new').map(a => a.path), withAttachments('new', ''));
  const text = refs ? F.text.trim() + '\n\n' + refs : F.text; if (texts && refs) texts = texts.map(x => x + ' ' + refs);
  if (refs === null) fail = T('pièces jointes non recopiées sur ' + F.host, 'attachments not copied to ' + F.host);
  else try {
    const res = await fetch(htApi(F.host, '/api/headless/new'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ kind: K.id, ...(texts ? { texts } : { text }), cwd: K.cwdChoice ? F.cwd : '', model: F.model, notify: !!F.notify, ...(at ? { at } : {}), ...(F.from ? { from: F.from.id, fromTitle: F.from.title || '' } : {}) }) });
    r = await res.json().catch(() => null);
    if (!r || r.error || !r.id) fail = (r && r.error) || T('erreur ' + res.status, 'error ' + res.status);
  } catch { fail = T('échec de la demande', 'request failed'); }
  launching = false;
  if (fail) { if (go && $('nf-go') === go) { go.disabled = false; go.classList.remove('sending'); } return htFormError(fail); }   // l'erreur reste dans le formulaire
  try { localStorage.setItem('cc.htkind', K.id); if (K.cwdChoice && F.cwd && !F.host) localStorage.setItem('cc.newcwd', F.cwd); } catch {}
  if (draft) { try { await fetch('/api/draft-delete', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: draft.id }) }); } catch { /* le brouillon reste : il se supprime à la main */ } }
  // Ce qui est parti (ou programmé), combien, et ce qui n'a pas pu l'être : le lien mène à la ligne, ou à l'écran.
  clearAttachments('new');
  const S = htStarted(r, at ? htWhen(at, Date.now(), LOCALE) : ''); newPrefill = null; htFormClose();
  if (htPick != null && htPick !== F.host) htPick = null;      // la tâche lancée se voit : le filtre d'un autre poste tombe
  await loadHeadless(true); tick();
  htSay(S.text, S.link, () => (S.one ? openTaskRow(S.one) : openHeadless()));
}
async function htSaveDraft() {
  const F = htForm; if (!F || launching) return;
  if (F.from) return say(T('une copie de conversation ne se garde pas en brouillon', 'a copy of a conversation cannot be kept as a draft'));
  htFormRead();
  if (attBusy('new')) return htFormError(T('pièce jointe en cours d’envoi — un instant', 'attachment still uploading — one moment'));
  const draft = newPrefill && newPrefill.draft, body = { ...htDraft(F, draft ? draft.id : ''), attachments: attKept('new') };
  launching = true; say(T('enregistrement du brouillon…', 'saving the draft…'));
  try {
    const r = await (await fetch('/api/draft-save', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) })).json();
    launching = false;
    if (r.error) return htFormError(T('brouillon non enregistré : ', 'draft not saved: ') + r.error);
    say(draft ? T('brouillon mis à jour', 'draft updated') : T('brouillon enregistré — il t’attend en tête de liste', 'draft saved — it waits at the top of the list'));
    clearAttachments('new'); newPrefill = null; htFormClose(); tick(); return;
  } catch { htFormError(T('échec de la demande', 'request failed')); }
  launching = false;
}
