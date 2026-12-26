// DÉMARRAGE de la page : chargé en dernier, une fois le cœur (app.js) et le module lanceur (launcher.js, ou son
// remplaçant vide launcher-off.js) définis — la première lecture de l'état peut alors tout dessiner.
// La fenêtre d'un fichier (?view=file) ne lit pas l'état du poste : elle n'affiche que ce fichier.
if (FILE_WIN) fileViewStart(); else {
{ const r = routeParse(location.search);                                          // adresse d'arrivée (lien, F5, notification)
  if (r.view) pendingRoute = r;                                                   // un écran se dessine sur l'état (modules, liste) : au 1er tick
  else if (selected && r.sel) setPane(true); }                                    // lien direct : on arrive sur la session
tick(); loadClosed(); loadRuns(); setInterval(() => { if (!ticking) whenQuiet('tick', () => { if (!ticking) tick(); }); else if (link.down) drawLink(); }, 2000); setInterval(loadClosed, 30000); runTimer = setInterval(loadRuns, 30000); setInterval(loadAutomations, 30000); setInterval(loadDeploys, 30000); setInterval(() => loadHeadless(), 5000);   // tâches sans terminal : loadHeadless espace lui-même ses lectures quand rien ne tourne
setInterval(() => { for (const m of document.querySelectorAll('.spinm[data-since]')) m.textContent = spinMeta(m); }, 1000);   // chrono « au travail »
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (!ticking) tick(); loadRuns(); loadAutomations(); loadDeploys(); loadGestures(); loadHeadless(true); } });
setInterval(loadGestures, 60000);
}
