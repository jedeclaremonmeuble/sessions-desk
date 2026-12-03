// Page : notifications poussées (module « push ») — pushView (ce que la ligne des réglages dit et offre) et
// deviceLabel (le nom gardé avec l'abonnement). Fonctions PURES extraites de app.js. Et le service worker se compile.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const src = grab(/\nfunction pushView\(s\) \{[\s\S]*?\n\}\n/, 'pushView') + grab(/\nfunction deviceLabel\(ua\) \{[\s\S]*?\n\}\n/, 'deviceLabel');
type View = { can: boolean; on: boolean; why: string | null } | null;
const load = (lang: 'fr' | 'en') => new Function(`const T = (fr, en) => ${lang === 'fr' ? 'fr' : 'en'};${src}\nreturn { pushView, deviceLabel };`)() as { pushView: (s: unknown) => View; deviceLabel: (ua: unknown) => string };
const fr = load('fr'), en = load('en');
const env = (more: object = {}) => ({ module: true, secure: true, supported: true, ios: false, standalone: false, permission: 'default', subscribed: false, ...more });

describe('pushView', () => {
  test('module éteint : pas de ligne', () => {
    expect(fr.pushView(env({ module: false }))).toBeNull();
    expect(fr.pushView(null)).toBeNull();
  });
  test('prêt : un bouton, et ce qu’il apporte ; abonné : allumé, sans phrase', () => {
    expect(fr.pushView(env())).toMatchObject({ can: true, on: false });
    expect(fr.pushView(env())!.why).toContain('page fermée');
    expect(en.pushView(env({ subscribed: true, permission: 'granted' }))).toEqual({ can: true, on: true, why: null });
  });
  test('ce qui empêche est dit, sans bouton : http, iPhone hors écran d’accueil, navigateur, refus', () => {
    expect(fr.pushView(env({ secure: false }))).toMatchObject({ can: false, why: expect.stringContaining('https') });
    expect(fr.pushView(env({ supported: false, ios: true }))!.why).toContain('écran d’accueil');
    expect(en.pushView(env({ supported: false, ios: true }))!.why).toContain('Home Screen');
    expect(fr.pushView(env({ supported: false, ios: true, standalone: true }))!.why).toContain('Ce navigateur');
    expect(fr.pushView(env({ supported: false }))).toMatchObject({ can: false, why: expect.stringContaining('Ce navigateur') });
    expect(fr.pushView(env({ permission: 'denied', subscribed: true }))).toMatchObject({ can: false, on: false, why: expect.stringContaining('refusées') });
  });
});

describe('deviceLabel', () => {
  test('système et navigateur, rien de plus', () => {
    expect(fr.deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('iPhone · Safari');
    expect(fr.deviceLabel('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36')).toBe('Android · Chrome');
    expect(fr.deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0')).toBe('Windows · Edge');
    expect(fr.deviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('Linux · Firefox');
    expect(fr.deviceLabel('')).toBe('appareil');
    expect(en.deviceLabel(undefined)).toBe('device');
  });
});

describe('service worker (page/sw.js)', () => {
  const sw = readFileSync(join(PAGE_DIR, 'sw.js'), 'utf8');
  type Shown = { title: string; opts: { body: string; tag: string; data: { q: string } } };
  const run = (data: unknown): { shown: Shown[]; opened: string[] } => {
    const handlers: Record<string, (e: unknown) => void> = {}, shown: Shown[] = [], opened: string[] = [];
    const self = { addEventListener: (n: string, f: (e: unknown) => void) => { handlers[n] = f; }, skipWaiting: () => undefined, location: { origin: 'https://poste.example.ts.net' },
      registration: { showNotification: (title: string, opts: Shown['opts']) => { shown.push({ title, opts }); return Promise.resolve(); } },
      clients: { claim: () => Promise.resolve(), matchAll: () => Promise.resolve([]), openWindow: (u: string) => { opened.push(u); return Promise.resolve(); } } };
    new Function('self', sw)(self);
    handlers.push!({ data: data === undefined ? null : { json: () => { if (data === 'illisible') throw new Error('x'); return data; } }, waitUntil: () => undefined });
    handlers.notificationclick!({ notification: { close: () => undefined, data: shown[0]!.opts.data }, waitUntil: () => undefined });
    return { shown, opened };
  };
  test('n’intercepte aucune requête et ne met rien en cache', () => {
    expect(sw).not.toMatch(/addEventListener\('fetch'|caches\./);
  });
  test('affiche le message reçu ; le clic ouvre la session sur l’adresse de l’appareil', async () => {
    const r = run({ kind: 'waiting', title: 'Panier attend une réponse', text: 'Je continue ?', q: '?sel=abc' });
    expect(r.shown[0]).toMatchObject({ title: 'Panier attend une réponse', opts: { body: 'Je continue ?', tag: '?sel=abc', data: { q: '?sel=abc' } } });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(r.opened).toEqual(['https://poste.example.ts.net/?sel=abc']);
  });
  test('message illisible, vide, ou lien qui n’est pas une requête de la page : une notification quand même, vers la page', async () => {
    for (const d of ['illisible', undefined, { title: 12, q: 'https://example.com/' }, { q: '//example.com' }]) {
      const r = run(d);
      expect(r.shown[0]!.title).toBe('Sessions Desk');
      await new Promise((ok) => setTimeout(ok, 0));
      expect(r.opened).toEqual(['https://poste.example.ts.net/']);
    }
  });
});
