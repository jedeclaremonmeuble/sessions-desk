// Page : désigner une session depuis une autre — sessionRef (la référence copiée), followUp (le formulaire « Nouvelle
// session » prérempli qui cite la session d'origine) et leurs boutons dans actionsFor.
// Fonctions PURES extraites de app.js et exécutées seules.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const grab = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const src = grab(/\nfunction sessionRef\(it\) \{[\s\S]*?\n\}\n/, 'sessionRef') + grab(/\nfunction followUp\(it\) \{[\s\S]*?\n\}\n/, 'followUp') + grab(/\nfunction summaryAsk\(\) \{[\s\S]*?\n\}\n/, 'summaryAsk') + grab(/\nfunction summaryReply\([^)]*\) \{[\s\S]*?\n\}\n/, 'summaryReply') + grab(/\nfunction withSummary\([^)]*\) \{[\s\S]*?\n\}\n/, 'withSummary') + grab(/\nfunction sesRefParts\([^)]*\) \{[\s\S]*?\n\}\n/, 'sesRefParts')
  + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor');
interface Form { follow: { sessionId: string; machine: string; title: string }; title: string; prompt: string; tags: Array<{ axis: string; v: string }>; note: string; caret: number }
type Act = { id: string; label: string; disabled: boolean };
type Part = string | { id: string; t: string };
const load = (lang: 'fr' | 'en') => new Function(`const T = (fr, en) => ${lang === 'fr' ? 'fr' : 'en'};${src}\nreturn { sessionRef, followUp, sesRefParts, actionsFor, summaryAsk, summaryReply, withSummary };`)() as
  { summaryAsk: () => { mark: string; text: string }; summaryReply: (items: unknown, mark: string) => string; withSummary: (prompt: string, summary: string, head: string) => string; sessionRef: (it: unknown) => string; followUp: (it: unknown) => Form | null; sesRefParts: (s: string, known: (id: string) => string | null) => Part[]; actionsFor: (it: object, ctx?: object) => Act[] };
const fr = load('fr'), en = load('en');
const SID = '6d193f22-0000-4000-8000-000000000001';
const sess = (more: object = {}) => ({ kind: 'open', key: 'k', status: 'idle', state: 'idle', sessionId: SID, title: 'Arrondi du total du panier', cwd: 'C:\\code\\boutique', ...more });

describe('sessionRef', () => {
  test('le titre et l’identifiant entier ; le poste quand un autre la porte', () => {
    expect(fr.sessionRef(sess())).toBe(`session « Arrondi du total du panier » (${SID})`);
    expect(en.sessionRef(sess())).toBe(`session "Arrondi du total du panier" (${SID})`);
    expect(fr.sessionRef(sess({ kind: 'peer', machine: 'portable' }))).toBe(`session « Arrondi du total du panier » (${SID}@portable)`);
  });
  test('sans titre : l’identifiant seul ; un titre sur plusieurs lignes tient sur une', () => {
    expect(fr.sessionRef(sess({ title: '', name: '' }))).toBe(`session (${SID})`);
    expect(fr.sessionRef(sess({ title: 'Un\n  titre' }))).toBe(`session « Un titre » (${SID})`);
    expect(fr.sessionRef(null)).toBe('');
    expect(fr.sessionRef({ kind: 'run' })).toBe('');
  });
  test('la page reconnaît l’identifiant de la référence et en fait un lien', () => {
    const known = (id: string) => (id === SID.slice(0, 8) ? SID : null);
    expect(fr.sesRefParts(fr.sessionRef(sess()), known)).toEqual(['session « Arrondi du total du panier » (', { id: SID.slice(0, 8), t: SID }, ')']);
    expect(fr.sesRefParts(fr.sessionRef(sess({ machine: 'portable' })), known)).toContainEqual({ id: SID.slice(0, 8), t: SID });
  });
});

describe('followUp', () => {
  test('la tâche s’écrit au-dessus : le message commence par des lignes vides, puis cite la session, son dossier, sa branche et sa PR', () => {
    const f = fr.followUp(sess({ git: { branch: 'fix/arrondi-panier' }, pr: 131 }))!;
    expect(f.title).toBe('Suite de « Arrondi du total du panier »');
    expect(f.caret).toBe(0);
    expect(f.prompt.startsWith('\n\nContexte : cette demande fait suite à la session « Arrondi du total du panier » (' + SID + ') — dossier C:\\code\\boutique · branche fix/arrondi-panier · pull request #131.\n')).toBe(true);
    expect(f.prompt).toContain('`sd read 6d193f22`');
    expect(f.prompt).toContain('ne lui écris pas sans que je le demande');
    expect(f.note).toContain('Enregistrer en brouillon');
  });
  test('en anglais, sans dossier, branche ni PR ; session d’un autre poste : sd la cherche là-bas', () => {
    const f = en.followUp(sess({ cwd: '', machine: 'portable' }))!;
    expect(f.prompt).toContain(`Context: this request follows the session "Arrondi du total du panier" (${SID}@portable).\n`);
    expect(f.prompt).toContain('`sd read 6d193f22@portable`');
    expect(f.title).toBe('Follow-up of "Arrondi du total du panier"');
  });
  test('les tags modifiables suivent ; sans identifiant : rien', () => {
    expect(fr.followUp(sess({ tags: [{ axis: 'domaine', v: 'panier' }, { axis: 'hd', v: 'HD-111111' }] }))!.tags).toEqual([{ axis: 'domaine', v: 'panier' }]);
    expect(fr.followUp(sess({ title: '' }))!.title).toBe('Suite de « 6d193f22 »');
    expect(fr.followUp({ kind: 'open' })).toBeNull();
    expect(fr.followUp(null)).toBeNull();
  });
});

describe('résumé demandé à la session d’origine', () => {
  const q = fr.summaryAsk(), A = (t: string, n?: string) => ({ r: 'assistant', t, ...(n ? { n } : {}) }), U = (t: string) => ({ r: 'user', t });
  test('followUp dit à qui le demander', () => {
    expect(fr.followUp(sess({ machine: 'portable' }))!.follow).toEqual({ sessionId: SID, machine: 'portable', title: 'Arrondi du total du panier' });
    expect(fr.followUp(sess({ title: '' }))!.follow).toEqual({ sessionId: SID, machine: '', title: '6d193f22' });
  });
  test('le message commence par sa marque, n’est pas une commande et interdit d’agir', () => {
    expect(q.text.startsWith(q.mark)).toBe(true);
    expect(q.text.startsWith('/')).toBe(false);
    expect(q.text).toContain('Ne modifie rien et ne lance rien');
    expect(en.summaryAsk().text).toContain('Change nothing and run nothing');
  });
  test('la réponse : les textes écrits depuis notre message, sans les appels d’outils', () => {
    expect(fr.summaryReply([U('avant'), A('vieux'), U(q.text), A('Où on en est.'), A('', 'Read'), A('lecture', 'Read'), A('Reste à faire.')], q.mark)).toBe('Où on en est.\n\nReste à faire.');
  });
  test('rien tant que notre message n’est pas le dernier reçu, ou que rien n’est écrit depuis', () => {
    expect(fr.summaryReply([U('avant'), A('réponse d’avant')], q.mark)).toBe('');
    expect(fr.summaryReply([U(q.text)], q.mark)).toBe('');
    expect(fr.summaryReply([U(q.text), A('résumé'), U('autre chose'), A('autre réponse')], q.mark)).toBe('');
    expect(fr.summaryReply(null, q.mark)).toBe('');
  });
  test('le résumé se pose à la fin du premier message, et remplace un résumé déjà posé', () => {
    const one = fr.withSummary('Ma tâche\n\nContexte : suite de la session.\n', ' premier \n', 'Résumé :');
    expect(one).toBe('Ma tâche\n\nContexte : suite de la session.\n\nRésumé :\npremier');
    expect(fr.withSummary(one, 'second', 'Résumé :')).toBe('Ma tâche\n\nContexte : suite de la session.\n\nRésumé :\nsecond');
  });
});

describe('actionsFor : les deux boutons', () => {
  const ids = (l: Act[]) => l.map((a) => a.id);
  test('session ouverte, d’un autre poste ou fermée : la référence après la commande de reprise, la suite avant la dérivation', () => {
    for (const it of [sess(), sess({ status: 'busy', state: 'busy' }), sess({ kind: 'peer', machine: 'portable' }), sess({ kind: 'closed' })]) {
      const l = ids(fr.actionsFor(it));
      expect(l.indexOf('ref')).toBe(l.indexOf('copy') + 1);
      expect(l.indexOf('followUp')).toBe(l.indexOf('fork') - 1);
    }
    expect(fr.actionsFor(sess()).find((a) => a.id === 'ref')!.label).toBe('⧉ Copier la référence de la session');
    expect(en.actionsFor(sess()).find((a) => a.id === 'followUp')!.label).toBe('↪ Prepare a session that follows this one');
  });
  test('absents d’un run et d’un automate sans terminal', () => {
    for (const it of [{ kind: 'run', key: 'r', run: {} }, sess({ headless: true })]) { const l = ids(fr.actionsFor(it)); expect(l).not.toContain('ref'); expect(l).not.toContain('followUp'); }
  });
  test('à distance en lecture seule : jouables — l’un copie, l’autre ouvre un formulaire', () => {
    const l = fr.actionsFor(sess(), { remote: true, canWrite: false });
    for (const id of ['ref', 'followUp']) expect(l.find((a) => a.id === id)!.disabled).toBe(false);
  });
});
