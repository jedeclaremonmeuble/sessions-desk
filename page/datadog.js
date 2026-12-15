// DATADOG — la partie de la page propre au module « datadog » : le tableau de bord à la place de la liste dans la vue
// « Postes » (🖧), et le choix entre les deux. Chargé après le cœur (app.js) et avant le démarrage (start.js), dans la
// même portée ; le serveur ne l'envoie que si le module est allumé — sinon la même adresse sert datadog-off.js, qui
// définit à vide ce que le cœur en appelle (server/src/page-modules.ts, server/test/page-syntax.test.ts).

// Rien à montrer : module éteint, ou qui envoie sans nommer de tableau.
const datadogOff = () => !(data && data.datadog && (data.datadog.url || data.datadog.embed));
const DD_KEY = 'cc.hostsDash';
const datadogShown = () => { try { return !datadogOff() && data.datadog.embed && localStorage.getItem(DD_KEY) === '1'; } catch { return false; } };
// Une adresse signée ne sert qu'une fois et 30 minutes : l'écran resté ouvert en redemande une avant.
const DD_RENEW_MS = 25 * 60000;
// ddNote est PURE (testée par server/test/datadog-page.test.ts) : (état du module, maintenant) → { text, bad } : ce que
// l'écran dit de l'envoi des mesures de ce poste.
function ddNote(dd, now) {
  if (!dd || !dd.sending) return { text: T('Ce poste n’envoie pas ses mesures (clé « modules.datadog.apiKeyFile »).', 'This machine does not send its metrics ("modules.datadog.apiKeyFile" key).'), bad: false };
  if (dd.error) return { text: T('Mesures de ce poste non envoyées : ', 'Metrics of this machine not sent: ') + dd.error, bad: true };
  if (!dd.at) return { text: T('Premier envoi des mesures de ce poste en cours.', 'First sending of the metrics of this machine in progress.'), bad: false };
  const m = Math.max(0, Math.floor((now - dd.at) / 60000));
  return { text: m ? T('Mesures de ce poste envoyées il y a ' + m + ' min.', 'Metrics of this machine sent ' + m + ' min ago.') : T('Mesures de ce poste envoyées à l’instant.', 'Metrics of this machine just sent.'), bad: false };
}
// La rangée sous le titre de la vue « Postes » : Liste / Tableau de bord, et le lien vers Datadog.
function datadogBar() {
  const bar = el('div', 'ddbar'), shown = datadogShown();
  if (data.datadog.embed) for (const [dash, txt] of [[false, T('Liste', 'List')], [true, T('Tableau de bord', 'Dashboard')]]) {
    const b = el('button', shown === dash ? 'on' : null, txt); b.type = 'button'; b.setAttribute('aria-pressed', String(shown === dash));
    b.onclick = () => { try { localStorage.setItem(DD_KEY, dash ? '1' : '0'); } catch { /* le choix ne sera pas retenu */ } renderHosts(true); };
    bar.append(b);
  }
  if (data.datadog.url) { const a = el('a', null, T('Ouvrir dans Datadog ↗', 'Open in Datadog ↗')); a.href = data.datadog.url; a.target = '_blank'; a.rel = 'noopener'; bar.append(a); }
  return bar;
}
let ddAsked = 0;   // dernière demande d'adresse
async function ddLoad(frame, err) {
  ddAsked = Date.now(); let r;
  try { r = await (await fetch('/api/datadog/embed', { cache:'no-store' })).json(); } catch { r = { error: T('serveur injoignable', 'server unreachable') }; }
  if (!frame.isConnected) return;
  err.textContent = r.error || ''; err.hidden = !r.error; frame.hidden = !r.url;
  if (!r.url) { ddAsked = Date.now() - DD_RENEW_MS + 60000; return; }   // refus : nouvel essai dans une minute
  // Signée : Datadog n'a pas à savoir d'où. Sinon le partage se fie au domaine de la page : il faut le lui dire.
  frame.referrerPolicy = r.signed ? 'no-referrer' : 'origin'; frame.src = r.url;
}
// Appelé toutes les 2 s comme le reste : le cadre, lui, n'est recréé que si l'écran a changé (il se rechargerait).
function renderDatadog() {
  const main = $('main'), n = ddNote(data.datadog, Date.now() - skew), sig = data.datadog.url || '';
  if (detailKey !== '__hosts_dd__' || !$('ddframe') || main.dataset.hosts !== sig) {
    detailKey = '__hosts_dd__'; main.dataset.hosts = sig; main.replaceChildren();
    const said = el('div', 'meta'), err = el('div', 'empty'), f = el('iframe', 'ddframe'); said.id = 'ddnote'; err.id = 'dderr'; err.hidden = true;
    f.id = 'ddframe'; f.title = T('Tableau de bord Datadog des postes', 'Datadog dashboard of the machines'); f.allow = 'fullscreen';
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
    main.append(el('div', 'dtitle', T('Postes', 'Machines')), datadogBar(), said, err, f);
    ddLoad(f, err);
  } else if (Date.now() - ddAsked > DD_RENEW_MS) ddLoad($('ddframe'), $('dderr'));
  const line = $('ddnote'); if (line.textContent !== n.text) line.textContent = n.text;
  line.classList.toggle('ddbad', n.bad);
}
