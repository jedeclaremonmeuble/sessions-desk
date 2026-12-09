// ── PROMPT RAPIDE (module « prompts », prompts.ts) ───────────────────────────────────────────────────────────────────
// Une boîte ouverte par ⚡ (ou « q ») : tu choisis une recette, tu dictes ou tapes ce que tu veux, le serveur te rend un
// texte rédigé par un petit modèle — sans ouvrir de session —, tu le relis, tu le corriges, puis il part sur ton clic.
// La recette intégrée écrit un message Teams 1:1 : à quelqu'un avec qui tu as déjà un chat (son nom se complète), ou à
// une adresse de connexion tapée en entier (le chat 1:1 est ouvert à l'envoi). L'envoi passe par le poste qui lit Teams
// (teamsApi). Une recette « texte » se copie. Rien n'est gardé d'une demande à l'autre, rien ne part sans le clic.
const promptsOff = () => !(data && data.modules && data.modules.prompts);
let promptsOpen = false;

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

// promptTarget est PURE (testée par server/test/prompts-page.test.ts) : à qui part le message, d'après ce qui est tapé.
// { chatId, label } : un chat 1:1 connu (nom exact, sinon le seul nom qui contient ce qui est tapé) ; { to, label } :
// une adresse de connexion, son chat sera ouvert à l'envoi ; { ambiguous } : plusieurs noms possibles ; null : personne.
function promptTarget(typed, people) {
  const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const raw = String(typed || '').trim(), t = key(raw); if (!t) return null;
  const list = Array.isArray(people) ? people : [];
  const exact = list.find(p => key(p.label) === t); if (exact) return { chatId: exact.chatId, label: exact.label };
  if (/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]{0,180}$/.test(raw.toLowerCase())) {
    const name = raw.split('@')[0].split(/[._-]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    return { to: raw.toLowerCase(), label: name || raw };
  }
  if (t.length < 2) return null;
  const near = list.filter(p => key(p.label).includes(t));
  return near.length === 1 ? { chatId: near[0].chatId, label: near[0].label } : near.length ? { ambiguous: near.length } : null;
}

// promptToHint est PURE (testée par server/test/prompts-page.test.ts) : ce que la boîte dit du destinataire tapé.
function promptToHint(typed, target, fr) {
  if (!String(typed || '').trim()) return fr ? 'Un nom parmi tes chats Teams, ou une adresse de connexion (prenom.nom@…).' : 'A name among your Teams chats, or a sign-in address (first.last@…).';
  if (!target) return fr ? 'Personne de ce nom parmi tes chats 1:1 : tape son adresse de connexion en entier.' : 'Nobody by that name among your 1:1 chats: type their full sign-in address.';
  if (target.ambiguous) return fr ? target.ambiguous + ' noms possibles : précise.' : target.ambiguous + ' possible names: be more specific.';
  if (target.chatId) return (fr ? '→ ' + target.label + ' · chat 1:1 existant' : '→ ' + target.label + ' · existing 1:1 chat');
  return fr ? '→ ' + target.to + ' · le chat 1:1 sera ouvert (ou retrouvé) à l’envoi' : '→ ' + target.to + ' · the 1:1 chat will be opened (or found) on sending';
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
      let cur = recipes[0], people = [], busy = '', drafted = false;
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
      const no = el('button', '', T('Fermer', 'Close')), draftB = el('button', '', ''), sendB = el('button', 'primary', '');
      no.type = draftB.type = sendB.type = 'button';
      const target = () => promptTarget(to.value, people);
      const toTeams = () => cur.output === 'teams' && teamsOn;
      const paint = () => {
        const t = target();
        toBox.hidden = cur.output !== 'teams';
        toHint.textContent = cur.output !== 'teams' ? '' : teamsOn ? promptToHint(to.value, t, fr) : T('Module « teams » éteint sur ce poste : le message rédigé se copie, il ne part pas d’ici.', 'The "teams" module is off on this machine: the drafted message is copied, it is not sent from here.');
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
          const r = t.chatId ? await postJson(teamsApi('/api/teams-reply'), { chatId: t.chatId, text }) : await postJson(teamsApi('/api/teams-direct'), { to: t.to, text });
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
      to.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.focus(); } };
      no.onclick = () => end(null); draftB.onclick = () => void draft(); sendB.onclick = () => void send();
      const btns = el('div', 'askbtns'); btns.append(no, draftB, sendB);
      d.append(tabs, toBox, inBox, out, err, btns);
      paint();
      setTimeout(() => (cur.output === 'teams' ? to : input).focus(), 0);
      // Les chats 1:1 connus, lus par le poste qui lit Teams : la boîte s'ouvre sans les attendre.
      if (teamsOn && recipes.some(r => r.output === 'teams')) {
        fetch(teamsApi('/api/teams-conversations'), { cache:'no-store' }).then(r => (r.ok ? r.json() : null)).then(v => {
          people = promptPeople(v && v.rows);
          dl.replaceChildren(...people.map(p => { const o = el('option'); o.value = p.label; return o; }));
          paint();
        }).catch(() => { /* sans la liste : une adresse tapée suffit */ });
      }
    });
  } finally { promptsOpen = false; dictStop(); }
}
