// PRÉSENCE — la partie de la page propre au module « presence » : le bandeau des interlocuteurs, en haut de la colonne
// des sessions. Pour chacun : sa photo (ses initiales à défaut), une pastille de disponibilité Teams, et au clic
// l'appel audio dans Teams ; son nom, son statut et le lien vers le chat au survol ou au clavier. Chargé après le
// cœur (app.js) et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le module est
// allumé — sinon la même adresse sert presence-off.js (server/src/page-modules.ts, server/test/page-syntax.test.ts).
// Le cœur n'appelle rien d'ici : le bandeau se tient seul, à son rythme (`presenceTick`).
//
// Les personnes viennent de la configuration du poste (`data.presence.people`) ; leur présence est lue par le poste qui
// lit Teams (`teamsApi`), au plus toutes les `data.presence.every` secondes et seulement page visible. Rien n'est écrit
// dans Teams : un clic ouvre l'application, qui demande elle-même confirmation avant d'appeler.

// Une lecture plus vieille que cela est montrée estompée : elle ne dit plus rien de sûr.
const PRS_STALE_MS = 5 * 60000;
// presenceWords est PURE (testée par server/test/presence-page.test.ts) : le mot de Graph → son libellé, '' s'il est inconnu.
function presenceWords(word) {
  const words = { Available: T('Disponible', 'Available'), AvailableIdle: T('Disponible', 'Available'), Busy: T('Occupé', 'Busy'), BusyIdle: T('Occupé', 'Busy'),
    DoNotDisturb: T('Ne pas déranger', 'Do not disturb'), Away: T('Absent', 'Away'), BeRightBack: T('De retour bientôt', 'Be right back'), Offline: T('Hors ligne', 'Offline'),
    InACall: T('En communication', 'In a call'), InAConferenceCall: T('En conférence', 'In a conference call'), InAMeeting: T('En réunion', 'In a meeting'),
    Presenting: T('Présente son écran', 'Presenting'), Inactive: T('Inactif', 'Inactive'), OffWork: T('Hors du travail', 'Off work'), OutOfOffice: T('Absent du bureau', 'Out of office'),
    UrgentInterruptionsOnly: T('Urgences seulement', 'Urgent interruptions only') };
  return Object.prototype.hasOwnProperty.call(words, word) ? words[word] : '';
}
// presenceLabel est PURE (testée) : (disponibilité, activité) → { dot, text }. L'activité, plus précise (« En réunion »),
// l'emporte quand elle est connue ; une disponibilité inconnue donne la pastille grise et « Statut inconnu ».
function presenceLabel(availability, activity) {
  // Ce que Graph dit de la disponibilité → la pastille.
  const dots = { Available:'ok', AvailableIdle:'ok', Busy:'busy', BusyIdle:'busy', DoNotDisturb:'dnd', Away:'away', BeRightBack:'away', Offline:'off' };
  const dot = Object.prototype.hasOwnProperty.call(dots, availability) ? dots[availability] : 'unk';
  return { dot, text: presenceWords(activity) || presenceWords(availability) || T('Statut inconnu', 'Status unknown') };
}
// presenceInitials est PURE (testée) : « Camille Martin » → « CM » ; une adresse → sa première lettre.
function presenceInitials(name) {
  const w = String(name || '').split('@')[0].split(/[\s._-]+/).map(x => (x.match(/[\p{L}\p{N}]/u) || [''])[0]).filter(Boolean);
  return ((w[0] || '?') + (w.length > 1 ? w[w.length - 1] : '')).toUpperCase();
}
// presenceLink est PURE (testée) : l'adresse qui ouvre Teams sur l'appel audio ('call') ou le chat ('chat') d'une
// personne ; '' sans adresse de connexion — l'application ne connaît qu'elle.
function presenceLink(kind, upn) {
  return /^[^\s@]+@[^\s@]+$/.test(String(upn || '')) ? 'msteams:/l/' + (kind === 'chat' ? 'chat' : 'call') + '/0/0?users=' + encodeURIComponent(upn) : '';
}
// presenceDue est PURE (testée) : faut-il relire ? (réglage, dernière demande, maintenant, page cachée, demande en cours).
function presenceDue(conf, asked, now, hidden, busy) {
  if (!conf || !Array.isArray(conf.people) || !conf.people.length || hidden || busy) return false;
  return now - asked >= Math.max(30, Number(conf.every) || 60) * 1000;
}
// presenceNote est PURE (testée) : la ligne sous le bandeau — ce qui empêche de lire, ou rien.
function presenceNote(got) {
  if (!got) return '';
  if (got.off) return T('Présence Teams éteinte sur le poste qui lit Teams : « "presence": true » dans modules.teams, puis « login ».', 'Teams presence is off on the machine that reads Teams: "presence": true in modules.teams, then "login".');
  return got.error ? T('Présence Teams non lue : ', 'Teams presence not read: ') + got.error : '';
}
// presenceCount est PURE (testée) : (personnes lues) → [{ dot, n }], le compte par couleur, les disponibles d'abord ; « ne
// pas déranger », rouge aussi, compte avec les occupés.
function presenceCount(people) {
  const by = {};
  for (const p of people || []) { const s = p.error ? 'unk' : presenceLabel(p.availability, p.activity).dot, d = s === 'dnd' ? 'busy' : s; by[d] = (by[d] || 0) + 1; }
  return ['ok', 'busy', 'away', 'off', 'unk'].filter(d => by[d]).map(dot => ({ dot, n: by[dot] }));
}

const PRS_KEY = 'sd.presence';
let prsFolded = foldGet(PRS_KEY);   // bandeau replié en une ligne : un compte par pastille
let prsGot = null, prsAsked = 0, prsBusy = false, prsSig = '';
async function presenceLoad() {
  prsBusy = true; prsAsked = Date.now();
  let got;
  try { got = await postJson(teamsApi('/api/teams-presence'), { people: data.presence.people }); } catch { got = { error: T('serveur injoignable', 'server unreachable') }; }
  prsBusy = false;
  // Un refus sans lecture (lecture seule, lien coupé) garde ce qui était affiché.
  if (got && Array.isArray(got.people)) prsGot = got; else if (!prsGot || !prsGot.at) prsGot = { at: 0, people: [], error: (got && got.error) || T('lecture impossible', 'could not be read') };
  presenceDraw();
}
function presenceChip(p, stale) {
  const who = p.name || p.key, s = p.error ? { dot: 'unk', text: p.error } : presenceLabel(p.availability, p.activity);
  const call = presenceLink('call', p.upn), chat = presenceLink('chat', p.upn);
  const chip = el('span', 'prs' + (stale ? ' stale' : ''));
  const av = el(call ? 'a' : 'span', 'prsav');
  if (call) { av.href = call; av.setAttribute('aria-label', T('Appeler ' + who + ' dans Teams — ' + s.text, 'Call ' + who + ' in Teams — ' + s.text)); } else av.tabIndex = 0;
  if (p.photo && /^data:image\//.test(p.photo)) { const img = el('img'); img.src = p.photo; img.alt = ''; img.width = 28; img.height = 28; av.append(img); }
  else av.append(el('span', 'prsini', presenceInitials(who)));
  av.append(el('i', 'prsdot ' + s.dot));
  const card = el('span', 'prscard'), box = el('span', 'prsin');
  box.append(el('b', null, who), el('span', 'prsst ' + s.dot, s.text));
  if (call || chat) {
    const act = el('span', 'prsact');
    if (call) { const a = el('a', null, T('📞 Appeler', '📞 Call')); a.href = call; a.title = T('Ouvre Teams sur l’appel audio : Teams demande confirmation avant d’appeler', 'Opens Teams on the audio call: Teams asks before calling'); act.append(a); }
    if (chat) { const a = el('a', null, T('💬 Chat', '💬 Chat')); a.href = chat; a.title = T('Ouvre la conversation dans Teams', 'Opens the conversation in Teams'); act.append(a); }
    box.append(act);
  }
  card.append(box); chip.append(av, card);
  return chip;
}
// Le bandeau n'est refait que si ce qu'il montre a changé : la carte ouverte au survol ne saute pas à chaque lecture.
function presenceDraw() {
  const box = $('presence'); if (!box) return;
  const on = !!(data && data.presence && Array.isArray(data.presence.people) && data.presence.people.length);
  const people = on && prsGot ? prsGot.people || [] : [], note = on ? presenceNote(prsGot) : '';
  const stale = !!(prsGot && prsGot.at && Date.now() - prsGot.at > PRS_STALE_MS);
  const sig = JSON.stringify([on, prsFolded, LANG, stale, note, people.map(p => [p.key, p.name, p.upn, p.availability, p.activity, p.error, (p.photo || '').length])]);
  if (sig === prsSig) return;
  prsSig = sig; box.hidden = !on || (!people.length && !note); box.replaceChildren();
  if (box.hidden) return;
  if (people.length) {
    const wrap = el('div', 'prswrap' + (prsFolded ? ' folded' : '')), fold = el('button', 'prsfold'); fold.type = 'button';
    fold.append(el('span', 'car', prsFolded ? '▸' : '▾')); fold.setAttribute('aria-expanded', String(!prsFolded));
    fold.title = prsFolded ? T('Déplier les interlocuteurs Teams', 'Unfold the Teams contacts') : T('Replier les interlocuteurs Teams', 'Fold the Teams contacts');
    fold.setAttribute('aria-label', fold.title);
    fold.onclick = () => { prsFolded = !prsFolded; foldSet(PRS_KEY, prsFolded); presenceDraw(); const b = box.querySelector('.prsfold'); if (b) b.focus({ preventScroll: true }); };
    wrap.append(fold); box.append(wrap);
    if (prsFolded) {
      fold.removeAttribute('aria-label'); fold.append(el('span', null, 'Teams'));
      const words = { ok: T('disponibles', 'available'), busy: T('occupés ou à ne pas déranger', 'busy or do not disturb'), away: T('absents', 'away'), off: T('hors ligne', 'offline'), unk: T('statut inconnu', 'status unknown') };
      for (const c of presenceCount(people)) { const s = el('span', 'prsst ' + c.dot + (stale ? ' stale' : ''), String(c.n)); s.title = c.n + ' ' + words[c.dot]; fold.append(s); }
    } else { const row = el('div', 'prsrow'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', T('Interlocuteurs : disponibilité Teams', 'Contacts: Teams availability')); for (const p of people) row.append(presenceChip(p, stale)); wrap.append(row); }
  }
  if (note) box.append(el('div', 'prsnote', note));
}
function presenceTick() {
  if (!data || !canWrite) return;   // lecture seule : la lecture est un POST, le bandeau reste absent
  if (presenceDue(data.presence, prsAsked, Date.now(), document.hidden, prsBusy)) void presenceLoad(); else presenceDraw();
}
setInterval(presenceTick, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) presenceTick(); });
