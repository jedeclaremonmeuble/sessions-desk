// Page : reprise du sujet d'une demande du lanceur par une session neuve — runTakeover (le formulaire prérempli), le
// bouton d'actionsFor, et ce que les amorces du formulaire font de ce message. Fonctions PURES extraites de app.js.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';

const js = readFileSync(join(PAGE_DIR, 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const grab = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const fn = (name: string): string => grab(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`), name);
const src = fn('runTakeover') + fn('scopingTakeover') + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + fn('actionsFor')
  + fn('optionDefaults') + fn('starterHead') + fn('readHead') + fn('dropHead') + fn('withCommand') + fn('branchProposal');
interface Form { title: string; prompt: string; tags: Array<{ axis: string; v: string }>; note: string }
type Act = { id: string; label: string; primary: boolean; disabled: boolean };
interface Page {
  runTakeover: (it: unknown) => Form | null; scopingTakeover: (hd: string, ticket: string, title: unknown, dir: unknown) => Form; actionsFor: (it: object, ctx?: object) => Act[];
  optionDefaults: (o: unknown) => number[]; starterHead: (cmd: string, args: string, o: unknown, picks: number[]) => string;
  readHead: (text: string, cmd: string, args: string, o: unknown) => { picks: number[]; rest: string } | null;
  dropHead: (text: string, shown: unknown[]) => string; withCommand: (text: string, cmd: string, others?: string[], args?: string) => string;
  branchProposal: (text: string, cmd: string, args?: string) => string;
}
const load = (lang: 'fr' | 'en') => new Function(`const T = (fr, en) => ${lang === 'fr' ? 'fr' : 'en'};${src}\nreturn { runTakeover, scopingTakeover, actionsFor, optionDefaults, starterHead, readHead, dropHead, withCommand, branchProposal };`)() as Page;
const fr = load('fr'), en = load('en');
const SID = '11111111-2222-3333-4444-555555555555';
const run = (more: object = {}, it: object = {}) => ({ kind: 'run', key: 'hd:111111',
  run: { hd: '111111', title: 'Le total du panier est faux', phase: 'diagnostic', dir: 'HD-111111\\20261127-093000', running: false, sessionId: SID, ...more }, ...it });

describe('scopingTakeover', () => {
  test('la demande de cadrage en première ligne, la demande d’origine et son dossier, rien sans go', () => {
    const f = fr.scopingTakeover('111111', '222222', 'Le total du panier  est faux', 'HD-111111\\20261127-145000-cadrage');
    expect(f.title).toBe('Cadrage de HD-222222');
    expect(f.prompt.split('\n')[0]).toBe('HD-222222 — cadrage ouvert depuis HD-111111 « Le total du panier est faux »');
    expect(f.prompt).toContain('le dossier « HD-111111 » des runs du lanceur');
    expect(f.prompt).toContain('Ne code rien, n’ouvre aucune PR et n’écris à personne sans mon go.');
    expect(f.prompt.startsWith('/')).toBe(false);
    expect(f.tags).toEqual([{ axis: 'fonction', v: 'cadrage' }]);
    expect(f.note).toContain('amorce de cadrage');
    expect(f.note).toContain('HD-111111 garde son étape');
  });
  test('en anglais aussi ; sans titre ni dossier, le message n’en parle pas', () => {
    const f = en.scopingTakeover('111111', '222222', null, '');
    expect(f.title).toBe('Scoping of HD-222222');
    expect(f.prompt.split('\n')[0]).toBe('HD-222222 — scoping opened from HD-111111');
    expect(f.prompt).toContain('then the original request HD-111111: what the launcher concludes');
    expect(f.prompt).toContain('Write no code, open no pull request and write to nobody without my go-ahead.');
  });
});

describe('runTakeover', () => {
  test('run terminé : le sujet en première ligne, le dossier du run, et rien sans go', () => {
    const f = fr.runTakeover(run())!;
    expect(f.title).toBe('Reprendre HD-111111');
    expect(f.prompt.split('\n')[0]).toBe('HD-111111 — Le total du panier est faux');
    expect(f.prompt).toContain('run affiché : diagnostic');
    expect(f.prompt).toContain('le dossier « HD-111111\\20261127-093000 » des runs du lanceur');
    expect(f.prompt).toContain('N’ouvre aucune PR, ne merge rien et n’écris à personne sans mon go.');
    expect(f.prompt).toContain('Ne lance rien en production (migration, script, correction de données) sans mon go : montre-moi d’abord ce que tu comptes exécuter et le résultat d’un essai à blanc.');
    expect(f.prompt.startsWith('/')).toBe(false);
    expect(f.note).toContain('HD-111111');
    expect(f.note).toContain('amorce');
  });
  test('en anglais aussi ; sans titre ni dossier, le message n’en parle pas', () => {
    const f = en.runTakeover(run({ title: null, dir: '', phase: 'suite' }))!;
    expect(f.title).toBe('Take over HD-111111');
    expect(f.prompt.split('\n')[0]).toBe('HD-111111');
    expect(f.prompt).toContain('run shown: suite');
    expect(f.prompt).toContain('Run nothing in production (migration, script, data fix) without my go-ahead');
    expect(f.prompt).toContain('First read the request: what the launcher concludes');
    expect(f.prompt).not.toContain('folder');
  });
  test('run en cours, run sans demande, ou autre chose qu’un run : rien', () => {
    for (const it of [run({ running: true }), run({ hd: null }), { kind: 'open', key: 'k', run: { hd: '111111' } }, null]) expect(fr.runTakeover(it)).toBeNull();
  });
  test('le titre de la demande tient sur une ligne ; les tags modifiables du run suivent, pas les autres', () => {
    const f = fr.runTakeover(run({ title: 'Total  faux\nsur le panier' }, { tags: [{ axis: 'domaine', v: 'panier' }, { axis: 'hd', v: 'HD-111111' }, { axis: 'fonction', v: 'arrondi', extra: 1 }] }))!;
    expect(f.prompt.split('\n')[0]).toBe('HD-111111 — Total faux sur le panier');
    // Le tag de reprise vient en plus : la page reconnaît la session à lui (takeoverSession), 8 tags au plus.
    expect(f.tags).toEqual([{ axis: 'domaine', v: 'panier' }, { axis: 'fonction', v: 'arrondi' }, { axis: 'fonction', v: 'reprise-demande' }]);
    expect(fr.runTakeover(run())!.tags).toEqual([{ axis: 'fonction', v: 'reprise-demande' }]);
    const many = fr.runTakeover(run({}, { tags: [...Array(9)].map((_, i) => ({ axis: 'fonction', v: 'mot-' + i })).concat([{ axis: 'fonction', v: 'reprise-demande' }]) }))!.tags;
    expect(many).toHaveLength(8); expect(many.filter((x: { v: string }) => x.v === 'reprise-demande')).toHaveLength(1);
  });
});

describe('une amorce posée devant ce message', () => {
  const options = [{ label: 'Profondeur', default: 'minimal', choices: [{ label: 'minimal', text: '--depth minimal' }, { label: 'standard', text: '--depth standard' }] },
    { label: 'Périmètre', default: 'auto', choices: [{ label: 'auto', text: '' }, { label: 'bugfix', text: '--scope bugfix' }] }];
  const s = { label: 'Workflow', cmd: '/my-workflow', args: '', options, needsBranch: true };
  // Ce que fait le clic sur le bouton de l'amorce dans le formulaire (renderNew).
  const click = (text: string) => fr.withCommand(fr.dropHead(text, [s]), s.cmd, [s.cmd], fr.starterHead(s.cmd, '', options, fr.optionDefaults(options)).slice(s.cmd.length).trim());

  test('la commande et ses options de départ passent devant, le sujet reste entier et se relit', () => {
    const p = fr.runTakeover(run())!.prompt, t = click(p);
    expect(t).toBe('/my-workflow --depth minimal ' + p);
    expect(fr.readHead(t, s.cmd, '', options)).toEqual({ picks: [0, 0], rest: p });
  });
  test('le nom de branche proposé vient de la première ligne : la demande et le début de son titre', () => {
    const head = fr.readHead(click(fr.runTakeover(run())!.prompt), s.cmd, '', options)!;
    expect(fr.branchProposal(s.cmd + ' ' + head.rest, s.cmd)).toBe('feat/hd-111111-le-total-du');
  });
});

describe('actionsFor : le bouton', () => {
  const ids = (l: Act[]) => l.map((a) => a.id);
  test('run terminé d’une demande : après « Reprendre dans un onglet », qui reste le geste principal', () => {
    const l = fr.actionsFor(run());
    expect(ids(l)).toEqual(['resume', 'takeover', 'launcher']);
    expect(l.filter((a) => a.primary).map((a) => a.id)).toEqual(['resume']);
    expect(l.find((a) => a.id === 'takeover')!.label).toBe('🧑‍💻 Reprendre dans une session neuve');
  });
  test('offert aussi quand la conversation est déjà rouverte, que son dossier a disparu ou que le run n’a pas de session', () => {
    expect(ids(fr.actionsFor(run({}, { resumed: SID })))).toEqual(['session', 'takeover', 'launcher']);
    expect(ids(fr.actionsFor(run({ cwdGone: true })))).toEqual(['resume', 'takeover', 'launcher']);
    expect(ids(fr.actionsFor(run({ sessionId: null })))).toEqual(['takeover', 'launcher']);
  });
  test('absent d’un run en cours et d’un run sans demande', () => {
    expect(ids(fr.actionsFor(run({ running: true })))).toEqual(['launcher']);
    expect(ids(fr.actionsFor(run({ hd: null })))).toEqual(['resume', 'launcher']);
  });
  test('à distance en lecture seule : il reste jouable — il ouvre un formulaire, que le serveur garde', () => {
    expect(fr.actionsFor(run(), { remote: true, canWrite: false }).find((a) => a.id === 'takeover')!.disabled).toBe(false);
  });
});
