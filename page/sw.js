// SERVICE WORKER du module « push » (server/src/push.ts) : il reçoit une notification poussée quand la page est
// fermée, l'affiche, et ouvre la page au clic. Rien d'autre : il ne met rien en cache et n'intercepte aucune requête,
// la page se charge toujours du serveur. Enregistré par la page seulement quand on active les notifications sur
// l'appareil (Affichage → Notifications sur cet appareil).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* message illisible : une notification nue plutôt que rien (le navigateur l'exige) */ }
  const title = typeof d.title === 'string' && d.title ? d.title : 'Sessions Desk';
  // Le lien est relatif (« ?sel=… ») : il s'ouvre sur l'adresse où cet appareil s'est abonné. Tout autre chose : la page.
  const q = typeof d.q === 'string' && d.q.startsWith('?') ? d.q : '';
  e.waitUntil(self.registration.showNotification(title, { body: typeof d.text === 'string' ? d.text : '', icon: '/icon-192.png', badge: '/icon-192.png',
    tag: q || String(d.kind || 'sd'), renotify: true, data: { q } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL('/' + ((e.notification.data && e.notification.data.q) || ''), self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(x => 'focus' in x);
    if (!c) return self.clients.openWindow(url);
    return (c.navigate ? c.navigate(url).catch(() => null) : Promise.resolve(null)).then(() => c.focus());
  }));
});
