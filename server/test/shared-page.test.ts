// Page : ce qu'elle partage avec le serveur d'un appareil à l'autre (sharedKey, sharedPlan, extraites de app.js).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function cut(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
const exact = /\nconst SHARED_EXACT = \[[^\n]*\];\n/.exec(js);
if (!exact) throw new Error('SHARED_EXACT introuvable dans la page');
const src = exact[0] + cut('sharedKey', 'k') + cut('sharedPlan', 'memory, known, local');
const { sharedKey, sharedPlan } = new Function(`${src}; return { sharedKey, sharedPlan };`)() as {
  sharedKey: (k: unknown) => boolean;
  sharedPlan: (memory: unknown, known: Record<string, number>, local: Record<string, string>) => { take: [string, string, number][]; give: [string, string][] };
};

describe('mémoire de la page : ce que la page prend au serveur et ce qu’elle lui donne', () => {
  test('clés partagées : la liste, et le dernier dossier de chaque poste', () => {
    for (const k of ['cc.notifSeen', 'cc.newmodel', 'cc.newcwd', 'cc.newcwd:poste-2', 'cc.runSeen', 'cc.parked.hide', 'cc.owedOff']) expect(sharedKey(k), k).toBe(true);
    for (const k of ['cc.sidew', 'cc.recent', 'cc.newcwdx', '', null, 3]) expect(sharedKey(k), String(k)).toBe(false);
  });
  test('une valeur du serveur plus récente que la dernière prise est prise ; une déjà prise ne l’est plus', () => {
    const p = sharedPlan({ 'cc.newmodel': { v: 'm2', at: 20 }, 'cc.notifSeen': { v: '5', at: 7 } }, { 'cc.notifSeen': 7 }, { 'cc.newmodel': 'm1', 'cc.notifSeen': '5' });
    expect(p.take).toEqual([['cc.newmodel', 'm2', 20]]);
    expect(p.give).toEqual([]);
  });
  test('ce que ce navigateur a et que le serveur n’a jamais reçu lui est donné', () => {
    const p = sharedPlan({ 'cc.newmodel': { v: 'm', at: 3 } }, {}, { 'cc.newcwd:poste-2': 'D:\\src', 'cc.newmodel': 'ancien' });
    expect(p.give).toEqual([['cc.newcwd:poste-2', 'D:\\src']]);
    expect(p.take).toEqual([['cc.newmodel', 'm', 3]]);
  });
  test('une clé que la page ne partage pas est ignorée, dans les deux sens ; serveur ancien : rien', () => {
    const p = sharedPlan({ 'cc.sidew': { v: '300', at: 9 }, x: null }, {}, { 'cc.sidew': '280' });
    expect(p).toEqual({ take: [], give: [] });
    expect(sharedPlan(undefined, {}, { 'cc.newmodel': 'm' })).toEqual({ take: [], give: [] });
  });
});
