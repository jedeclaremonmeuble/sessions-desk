// ── PROMPT RAPIDE (module « prompts », prompts.ts) ───────────────────────────────────────────────────────────────────
// Une boîte ouverte par ⚡ (ou « q ») : tu choisis une recette, tu dictes ou tapes ce que tu veux, le serveur te rend un
// texte rédigé par un petit modèle — sans ouvrir de session —, tu le relis, tu le corriges, puis il part sur ton clic.
// La recette intégrée écrit un message Teams 1:1 : à quelqu'un avec qui tu as déjà un chat (son nom se complète), à
// quelqu'un de l'annuaire de l'organisation quand le poste qui lit Teams le lit (réglage « directory » du module teams),
// ou à une adresse de connexion tapée en entier (le chat 1:1 est ouvert à l'envoi). L'envoi passe par le poste qui lit
// Teams (teamsApi). Une recette « texte » se copie. Rien n'est gardé d'une demande à l'autre, rien ne part sans le clic.
// « 📞 Appeler » lance un appel vocal Teams au même destinataire, sans rien rédiger : un lien msteams: que l'application
// Teams de l'appareil ouvre (elle demande de confirmer l'appel) ; le serveur n'y est pour rien.
const promptsOff = () => !(data && data.modules && data.modules.prompts);
let promptsOpen = false;
// « Dès que disponible » : le serveur du poste surveille la présence Teams de la personne et ouvre l'appel quand elle se
// libère (server/src/teams-call-waits.ts). Les attentes en cours (`data.callWaits`) se lisent sous l'en-tête, avec « Annuler ».

// promptCallKey est PURE (testée par server/test/prompts-page.test.ts) : du lien d'appel (promptCallLink), la personne
// telle que le serveur la surveille — son adresse de connexion ou son id Entra ; '' sans lien.
function promptCallKey(link) {
  const m = /[?&]users=([^&]+)$/.exec(String(link || ''));
  return m ? decodeURIComponent(m[1]).replace(/^8:orgid:/, '') : '';
}

// callWaitText est PURE (testée) : la ligne d'une attente — qui, jusqu'à quand (`hour`, déjà écrite), ce qui la retient.
function callWaitText(w, hour, fr) {
  const words = fr ? { Busy:'occupé·e', BusyIdle:'occupé·e', DoNotDisturb:'ne pas déranger', Away:'absent·e', BeRightBack:'de retour bientôt', Offline:'hors ligne', Available:'disponible, vérification…', AvailableIdle:'inactif·ve' }
    : { Busy:'busy', BusyIdle:'busy', DoNotDisturb:'do not disturb', Away:'away', BeRightBack:'be right back', Offline:'offline', Available:'available, checking…', AvailableIdle:'idle' };
  const why = w.held === 'you' ? (fr ? 'disponible, mais ton statut Teams ne l’est pas' : 'available, but your own Teams status is not')
    : w.held === 'error' ? (fr ? 'disponibilité illisible' : 'availability unreadable')
    : w.held === 'them' ? words[w.availability] || (fr ? 'statut inconnu' : 'unknown status') : (fr ? 'première lecture…' : 'first reading…');
  return '📞 ' + w.label + ' · ' + why + ' · ' + (fr ? 'jusqu’à ' : 'until ') + hour;
}
let callWaitsSig = '';
function callWaitsDraw() {
  const box = $('callwaits'); if (!box || !data) return;
  const list = Array.isArray(data.callWaits) ? data.callWaits : [], sig = JSON.stringify([LANG, canWrite, list]);
  if (sig === callWaitsSig) return;
  callWaitsSig = sig; box.hidden = !list.length; box.replaceChildren();
  for (const w of list) {
    const row = el('div', 'callwait');
    row.append(el('span', null, callWaitText(w, new Date(w.until).toLocaleTimeString(T('fr-FR', 'en-GB'), { hour:'2-digit', minute:'2-digit' }), T('fr', 'en') === 'fr')));
    if (canWrite) {
      const b = el('button', '', T('Annuler', 'Cancel')); b.type = 'button'; b.setAttribute('aria-label', T('Ne plus attendre ' + w.label, 'Stop waiting for ' + w.label));
      b.onclick = async () => {
        b.disabled = true;
        try { const r = await postJson('/api/teams-call-wait', { action:'cancel', id: w.id }); say(r.error || T('attente annulée : ', 'wait cancelled: ') + w.label); if (r.error) b.disabled = false; }
        catch { b.disabled = false; say(T('échec de la demande', 'request failed')); }
      };
      row.append(b);
    }
    box.append(row);
  }
}
setInterval(callWaitsDraw, 1000);

// promptPeople est PURE (testée par server/test/prompts-page.test.ts) : les personnes avec qui un chat 1:1 existe, lues
// dans la vue par conversation — une par nom, la conversation la plus récente d'abord.
function promptPeople(rows) {
  const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const seen = new Set(), out = [];
  for (const r of (Array.isArray(rows) ? rows : []).filter(r => r && r.type === 'oneOnOne' && r.chatId && key(r.label)).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))) {
    const k = key(r.label); if (seen.has(k)) continue;
    seen.add(k); out.push({ chatId: r.chatId, label: String(r.label).trim() });
  }
  return out;
}

// promptDirectory est PURE (testée par server/test/prompts-page.test.ts) : les personnes des chats 1:1, puis celles de
// l'annuaire de l'organisation (`users` : { id, name, upn }) qui n'y sont pas déjà par leur nom — { to: id Entra, label,
// upn }, leur chat sera ouvert à l'envoi. Deux comptes de l'annuaire au même nom portent leur adresse dans le libellé.
function promptDirectory(people, users) {
  const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const out = (Array.isArray(people) ? people : []).slice(), known = new Set(out.map(p => key(p.label)));
  const list = (Array.isArray(users) ? users : []).filter(u => u && typeof u.id === 'string' && u.id && key(u.name) && !known.has(key(u.name)));
  const count = new Map(); for (const u of list) count.set(key(u.name), (count.get(key(u.name)) || 0) + 1);
  for (const u of list) {
    const name = String(u.name).trim(), upn = typeof u.upn === 'string' ? u.upn : '';
    out.push({ to: u.id, label: count.get(key(name)) > 1 && upn ? name + ' (' + upn + ')' : name, upn });
  }
  return out;
}

// promptTarget est PURE (testée par server/test/prompts-page.test.ts) : à qui part le message, d'après ce qui est tapé.
// { chatId, label } : un chat 1:1 connu (nom exact, sinon le seul nom qui contient ce qui est tapé) ; { to, label, upn } :
// quelqu'un de l'annuaire, trouvé de la même façon ; { to, label } : une adresse de connexion tapée en entier — dans les
// deux cas son chat sera ouvert à l'envoi ; { ambiguous } : plusieurs noms possibles ; null : personne.
function promptTarget(typed, people) {
  const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const raw = String(typed || '').trim(), t = key(raw); if (!t) return null;
  const list = Array.isArray(people) ? people : [];
  const pick = p => (p.chatId ? { chatId: p.chatId, label: p.label } : { to: p.to, label: p.label, upn: p.upn || '' });
  const exact = list.find(p => key(p.label) === t); if (exact) return pick(exact);
  if (/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]{0,180}$/.test(raw.toLowerCase())) {
    const name = raw.split('@')[0].split(/[._-]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    return { to: raw.toLowerCase(), label: name || raw };
  }
  if (t.length < 2) return null;
  const near = list.filter(p => key(p.label).includes(t));
  return near.length === 1 ? pick(near[0]) : near.length ? { ambiguous: near.length } : null;
}

// promptCallLink est PURE (testée par server/test/prompts-page.test.ts) : le lien qui ouvre un appel vocal Teams vers le
// destinataire résolu par promptTarget, ou '' s'il n'est pas joignable ainsi. Quelqu'un de l'annuaire : son adresse de
// connexion (à défaut son id Entra) ; une adresse tapée : elle-même ; un chat 1:1 connu : la personne de l'annuaire de
// même nom, sinon celle des deux ids du chat (19:<id>_<id>@unq.gbl.spaces) que l'annuaire connaît — l'autre est soi.
function promptCallLink(target, users) {
  const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const t = target && typeof target === 'object' ? target : null; if (!t || t.ambiguous) return '';
  const list = (Array.isArray(users) ? users : []).filter(u => u && typeof u.id === 'string' && u.id);
  const who = u => (typeof u.upn === 'string' && u.upn ? u.upn : '8:orgid:' + u.id);
  let user = '';
  if (t.chatId) {
    const byName = list.filter(u => key(u.name) === key(t.label));
    const m = /^19:([0-9a-f-]{36})_([0-9a-f-]{36})@unq\.gbl\.spaces$/i.exec(String(t.chatId));
    const byId = m ? list.filter(u => [m[1], m[2]].some(x => x.toLowerCase() === u.id.toLowerCase())) : [];
    const one = byId.length === 1 ? byId[0] : byName.length === 1 ? byName[0] : null;
    if (one) user = who(one);
  } else if (typeof t.to === 'string' && t.to) {
    user = t.upn !== undefined ? (t.upn || '8:orgid:' + t.to) : t.to;
  }
  return user ? 'msteams:/l/call/0/0?users=' + encodeURIComponent(user) : '';
}

// promptToHint est PURE (testée par server/test/prompts-page.test.ts) : ce que la boîte dit du destinataire tapé.
// `dir` : le nombre de personnes lues dans l'annuaire de l'organisation (0 : annuaire non lu).
function promptToHint(typed, target, fr, dir) {
  if (!String(typed || '').trim()) {
    if (dir > 0) return fr ? 'Un nom parmi tes chats Teams ou l’annuaire de l’organisation (' + dir + ' personnes), ou une adresse de connexion.' : 'A name among your Teams chats or the organization’s directory (' + dir + ' people), or a sign-in address.';
    return fr ? 'Un nom parmi tes chats Teams, ou une adresse de connexion (prenom.nom@…).' : 'A name among your Teams chats, or a sign-in address (first.last@…).';
  }
  if (!target && dir > 0) return fr ? 'Personne de ce nom dans tes chats 1:1 ni dans l’annuaire : tape son adresse de connexion en entier.' : 'Nobody by that name in your 1:1 chats or in the directory: type their full sign-in address.';
  if (!target) return fr ? 'Personne de ce nom parmi tes chats 1:1 : tape son adresse de connexion en entier.' : 'Nobody by that name among your 1:1 chats: type their full sign-in address.';
  if (target.ambiguous) return fr ? target.ambiguous + ' noms possibles : précise.' : target.ambiguous + ' possible names: be more specific.';
  if (target.chatId) return (fr ? '→ ' + target.label + ' · chat 1:1 existant' : '→ ' + target.label + ' · existing 1:1 chat');
  const who = target.upn !== undefined ? target.label + (target.upn && !target.label.includes(target.upn) ? ' (' + target.upn + ')' : '') : target.to;
  return fr ? '→ ' + who + ' · le chat 1:1 sera ouvert (ou retrouvé) à l’envoi' : '→ ' + who + ' · the 1:1 chat will be opened (or found) on sending';
}

async function openPrompts() {
  if (promptsOff() || promptsOpen) return;
  if (!canWrite) return say(T('lecture seule à distance', 'read-only remotely'));
  promptsOpen = true;
  try {
    let recipes = [];
    try { const r = await fetch('/api/prompts', { cache:'no-store' }); recipes = r.ok ? ((await r.json()).recipes || []) : []; } catch { /* dit plus bas */ }
    if (!recipes.length) return say(T('aucune recette de prompt (modules.prompts de config.json)', 'no prompt recipe (modules.prompts of config.json)'));
    const teamsOn = !!(data && data.modules && data.modules.teams);
    await formDialog('teamdlg promptdlg', (d, end) => {
      let cur = recipes[0], chats = [], users = [], people = [], dirNote = '', busy = '', drafted = false;
      const fr = T('fr', 'en') === 'fr';
      d.append(el('div', 'askq', '⚡ ' + T('Prompt rapide', 'Quick prompt')));
      const tabs = el('div', 'promptrecs');
      const toBox = el('div', 'promptto'), to = el('input'), dl = el('datalist'), toHint = el('div', 'hint');
      to.type = 'text'; to.maxLength = 250; to.placeholder = T('À qui ?', 'To whom?'); to.setAttribute('aria-label', T('Destinataire', 'Recipient')); to.autocomplete = 'off';
      dl.id = 'prompt-people'; to.setAttribute('list', dl.id); toBox.append(to, dl, toHint);
      const inBox = el('div', 'promptin'), input = el('textarea'), bar = el('div', 'attach');
      input.rows = 4; input.maxLength = 4000; bar.dataset.key = 'prompt-quick';
      if (display.dictation === 'on' && dictApi()) bar.append(dictButton(bar));
      inBox.append(input, bar);
      const out = el('textarea', 'promptout'); out.rows = 6; out.maxLength = 8000; out.hidden = true; out.setAttribute('aria-label', T('Texte rédigé, à relire', 'Drafted text, to review'));
      const err = el('div', 'hint prompterr');
      const no = el('button', '', T('Fermer', 'Close')), callB = el('button', 'promptcall', ''), draftB = el('button', '', ''), sendB = el('button', 'primary', '');
      no.type = callB.type = draftB.type = sendB.type = 'button';
      const calls = el('div', 'promptcalls'), laterB = el('button', '', T('📞 Dès que disponible', '📞 When available')), until = el('select');
      laterB.type = 'button'; until.setAttribute('aria-label', T('Attendre jusqu’à', 'Wait until'));
      for (const [v, fr2, en2] of [['2h', 'pendant 2 h', 'for 2 h'], ['1h', 'pendant 1 h', 'for 1 h'], ['evening', 'jusqu’à 18 h', 'until 6 pm']]) { const o = el('option', null, T(fr2, en2)); o.value = v; until.append(o); }
      calls.append(callB, laterB, until); toBox.append(calls);
      const target = () => promptTarget(to.value, people);
      const toTeams = () => cur.output === 'teams' && teamsOn;
      const paint = () => {
        const t = target();
        toBox.hidden = cur.output !== 'teams';
        toHint.textContent = cur.output !== 'teams' ? '' : teamsOn ? promptToHint(to.value, t, fr, users.length) + (dirNote && !to.value.trim() ? ' ' + dirNote : '') : T('Module « teams » éteint sur ce poste : le message rédigé se copie, il ne part pas d’ici.', 'The "teams" module is off on this machine: the drafted message is copied, it is not sent from here.');
        input.placeholder = cur.hint || '';
        for (const b of tabs.children) { const on = b.dataset.id === cur.id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
        draftB.textContent = busy === 'draft' ? T('Rédaction…', 'Drafting…') : drafted ? T('Rédiger à nouveau', 'Draft again') : T('Rédiger', 'Draft');
        draftB.classList.toggle('primary', !drafted); draftB.disabled = !!busy || !input.value.trim();
        draftB.title = T('Fait rédiger ta demande par le modèle : tu relis avant tout envoi  ( Ctrl+Entrée )', 'Has the model draft your request: you review before anything is sent  ( Ctrl+Enter )');
        const ready = t && !t.ambiguous;
        sendB.hidden = !drafted;
        sendB.textContent = busy === 'send' ? T('Envoi…', 'Sending…') : toTeams() ? T('Envoyer' + (ready ? ' à ' + t.label : ' dans Teams'), 'Send' + (ready ? ' to ' + t.label : ' in Teams')) : T('Copier', 'Copy');
        sendB.disabled = !!busy || !out.value.trim() || (toTeams() && !ready);
        sendB.title = toTeams() ? T('Poste ce texte dans le chat 1:1, en ton nom  ( Ctrl+Entrée dans le texte )', 'Posts this text in the 1:1 chat, in your name  ( Ctrl+Enter in the text )') : '';
        const link = toTeams() ? promptCallLink(t, users) : '';
        calls.hidden = !toTeams();
        // Servi par le poste qui lit Teams lui-même : c'est sur son écran que l'appel s'ouvre.
        laterB.hidden = until.hidden = !Array.isArray(data.callWaits) || !!teamsHub(data);
        laterB.disabled = !!busy || !link;
        laterB.title = T('Surveille son statut Teams et ouvre l’appel sur le poste dès que vous êtes disponibles tous les deux ; Teams demande de confirmer avant d’appeler', 'Watches their Teams status and opens the call on the desktop as soon as you are both available; Teams asks you to confirm before dialling');
        callB.textContent = '📞 ' + (link ? T('Appeler ' + t.label, 'Call ' + t.label) : T('Appeler', 'Call'));
        callB.disabled = !!busy || !link;
        callB.title = link ? T('Ouvre un appel vocal Teams vers cette personne, dans l’application Teams de cet appareil  ( Ctrl+Maj+Entrée )', 'Opens a Teams voice call to this person, in the Teams app of this device  ( Ctrl+Shift+Enter )')
          : t && !t.ambiguous ? T('Adresse de cette personne inconnue (absente de l’annuaire lu) : tape son adresse de connexion pour l’appeler', 'This person’s address is unknown (not in the directory read): type their sign-in address to call them')
          : T('Choisis d’abord à qui', 'Choose who first');
      };
      const call = () => {
        const t = target(), link = toTeams() ? promptCallLink(t, users) : ''; if (!link || busy) return;
        const a = el('a'); a.href = link; a.rel = 'noopener'; a.hidden = true; d.append(a); a.click(); a.remove();
        say(T('appel Teams ouvert vers ', 'Teams call opened to ') + t.label); end(true);
      };
      const callLater = async () => {
        const t = target(), who = toTeams() ? promptCallKey(promptCallLink(t, users)) : ''; if (!who || busy) return;
        busy = 'call'; err.textContent = ''; paint();
        try {
          const r = await postJson('/api/teams-call-wait', { action:'add', who, label: t.label, until: until.value });
          if (r.error) err.textContent = r.error; else { say(T('appel dès que disponible : ', 'call when available: ') + t.label); end(true); return; }
        } catch { err.textContent = T('échec de la demande', 'request failed'); }
        busy = ''; paint();
      };
      const draft = async () => {
        const text = input.value.trim(); if (!text || busy) return;
        const t = target(); busy = 'draft'; err.textContent = ''; dictStop(); paint();
        try {
          const r = await postJson('/api/prompts-draft', { id: cur.id, input: text, to: cur.output === 'teams' ? (t && t.label) || to.value.trim() : '' });
          if (r.text) { out.value = r.text; out.hidden = false; drafted = true; } else err.textContent = r.error || T('échec de la demande', 'request failed');
        } catch { err.textContent = T('échec de la demande', 'request failed'); }
        busy = ''; paint(); if (drafted && !err.textContent) out.focus();
      };
      const send = async () => {
        const text = out.value.trim(); if (!text || busy) return;
        if (!toTeams()) {
          try { await navigator.clipboard.writeText(text); say(T('texte copié', 'text copied')); } catch { err.textContent = T('copie refusée par le navigateur', 'copy refused by the browser'); }
          return;
        }
        const t = target(); if (!t || t.ambiguous) return;
        busy = 'send'; err.textContent = ''; paint();
        try {
          const r = t.chatId ? await postJson(teamsApi('/api/teams-reply'), { chatId: t.chatId, text, follow: t.label }) : await postJson(teamsApi('/api/teams-direct'), { to: t.to, text, follow: t.label });
          if (r.error) err.textContent = r.error; else { say(T('message envoyé à ', 'message sent to ') + t.label); end(true); return; }
        } catch { err.textContent = T('échec de la demande : vérifie dans Teams avant de renvoyer', 'request failed: check in Teams before sending again'); }
        busy = ''; paint();
      };
      for (const r of recipes) {
        const b = el('button', 'promptrec', (r.icon ? r.icon + ' ' : '') + r.label); b.type = 'button'; b.dataset.id = r.id;
        b.onclick = () => { if (busy || cur === r) return; cur = r; drafted = false; out.value = ''; out.hidden = true; err.textContent = ''; paint(); };
        tabs.append(b);
      }
      tabs.hidden = recipes.length < 2;
      to.oninput = paint; input.oninput = paint; out.oninput = paint;
      const ctrlEnter = fn => e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void fn(); } };
      input.onkeydown = ctrlEnter(draft); out.onkeydown = ctrlEnter(send);
      to.onkeydown = e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey) { e.preventDefault(); call(); return; }
        if (e.key === 'Enter') { e.preventDefault(); input.focus(); }
      };
      no.onclick = () => end(null); callB.onclick = call; laterB.onclick = () => void callLater(); draftB.onclick = () => void draft(); sendB.onclick = () => void send();
      const btns = el('div', 'askbtns'); btns.append(no, draftB, sendB);
      d.append(tabs, toBox, inBox, out, err, btns);
      paint();
      setTimeout(() => (cur.output === 'teams' ? to : input).focus(), 0);
      // Les chats 1:1 connus, lus par le poste qui lit Teams : la boîte s'ouvre sans les attendre.
      if (teamsOn && recipes.some(r => r.output === 'teams')) {
        const list = () => {
          people = promptDirectory(chats, users);
          dl.replaceChildren(...people.map(p => { const o = el('option'); o.value = p.label; return o; }));
          paint();
        };
        fetch(teamsApi('/api/teams-conversations'), { cache:'no-store' }).then(r => (r.ok ? r.json() : null)).then(v => { chats = promptPeople(v && v.rows); list(); }).catch(() => { /* sans la liste : une adresse tapée suffit */ });
        // L'annuaire de l'organisation, gardé par le poste qui lit Teams (réglage « directory » ; éteint : rien de plus).
        postJson(teamsApi('/api/teams-people'), {}).then(v => {
          users = v && Array.isArray(v.people) ? v.people : [];
          dirNote = v && v.error && !v.off ? T('Annuaire de l’organisation non relu : ', 'Organization directory not refreshed: ') + v.error : '';
          list();
        }).catch(() => { /* poste d'une version antérieure, ou injoignable : les chats 1:1 suffisent */ });
      }
    });
  } finally { promptsOpen = false; dictStop(); }
}
