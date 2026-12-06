// Page : relecture d'une PR par une session neuve — freshReview (le formulaire prérempli) et le bouton d'actionsFor.
// Fonctions PURES extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const grab = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const src = grab(/\nfunction freshReview\(it\) \{[\s\S]*?\n\}\n/, 'freshReview') + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor');
interface Form { title: string; prompt: string; tags: Array<{ axis: string; v: string }>; note: string }
type Act = { id: string; label: string; disabled: boolean };
const load = (lang: 'fr' | 'en') => new Function(`const T = (fr, en) => ${lang === 'fr' ? 'fr' : 'en'};${src}\nreturn { freshReview, actionsFor };`)() as
  { freshReview: (it: unknown) => Form | null; actionsFor: (it: object, ctx?: object) => Act[] };
const fr = load('fr'), en = load('en');
const sess = (more: object = {}) => ({ kind: 'open', key: 'k', status: 'idle', state: 'idle', title: 'Arrondi du total du panier', pr: 131, prInfo: { state: 'OPEN' }, git: { branch: 'fix/arrondi-panier', top: 'C:\code\boutique' }, ...more });

describe('freshReview', () => {
  test('PR ouverte : un premier message qui nomme la PR, le sujet et la branche, et interdit d’écrire', () => {
    const f = fr.freshReview(sess())!;
    expect(f.title).toBe('Relecture de la PR #131');
    expect(f.prompt).toContain('pull request #131');
    expect(f.prompt).toContain('Sujet : Arrondi du total du panier.');
    expect(f.prompt).toContain('Branche : fix/arrondi-panier.');
    expect(f.prompt).toContain('`gh pr diff 131`');
    expect(f.prompt).toMatch(/Ne modifie aucun fichier, ne pousse rien, ne commente pas la pull request/);
    expect(f.prompt.startsWith('/')).toBe(false);
    expect(f.note).toContain('PR #131');
  });
  test('en anglais aussi, et sans sujet ni branche quand ils manquent', () => {
    const f = en.freshReview(sess({ title: '', name: '', git: null }))!;
    expect(f.title).toBe('Review of PR #131');
    expect(f.prompt).toContain('Change no file, push nothing, do not comment on the pull request');
    expect(f.prompt).not.toMatch(/Subject:|Branch:/);
  });
  test('état de la PR pas encore lu : proposée ; mergée, fermée ou sans PR : rien', () => {
    expect(fr.freshReview(sess({ prInfo: null }))).not.toBeNull();
    for (const it of [sess({ prInfo: { state: 'MERGED' } }), sess({ prInfo: { state: 'CLOSED' } }), sess({ pr: null }), null]) expect(fr.freshReview(it)).toBeNull();
  });
  test('les tags modifiables de la session suivent, pas les autres', () => {
    const f = fr.freshReview(sess({ tags: [{ axis: 'domaine', v: 'panier' }, { axis: 'hd', v: 'HD-111111' }, { axis: 'outil', v: 'api', extra: 1 }] }))!;
    expect(f.tags).toEqual([{ axis: 'domaine', v: 'panier' }, { axis: 'outil', v: 'api' }]);
  });
});

describe('actionsFor : le bouton', () => {
  const ids = (l: Act[]) => l.map((a) => a.id);
  test('présent sur une session ouverte dont la PR est ouverte, juste après « Nouvelle session à partir de celle-ci »', () => {
    const l = ids(fr.actionsFor(sess()));
    expect(l.indexOf('freshReview')).toBe(l.indexOf('fork') + 1);
    expect(fr.actionsFor(sess()).find((a) => a.id === 'freshReview')!.label).toBe('🔎 Faire relire la PR par une session neuve');
    expect(ids(fr.actionsFor(sess({ status: 'busy', state: 'busy' })))).toContain('freshReview');
  });
  test('absent sans PR, PR mergée, session fermée ou sans terminal', () => {
    for (const it of [sess({ pr: null }), sess({ prInfo: { state: 'MERGED' } }), sess({ kind: 'closed' }), sess({ headless: true })])
      expect(ids(fr.actionsFor(it))).not.toContain('freshReview');
  });
  test('session d’un autre poste : proposé aussi — la session neuve est lancée sur son poste', () => {
    expect(ids(fr.actionsFor(sess({ kind: 'peer', machine: 'portable' })))).toContain('freshReview');
  });
  test('à distance en lecture seule : il reste jouable — il ouvre un formulaire, que le serveur garde', () => {
    expect(fr.actionsFor(sess(), { remote: true, canWrite: false }).find((a) => a.id === 'freshReview')!.disabled).toBe(false);
  });
});
