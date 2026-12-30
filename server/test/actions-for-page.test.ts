// Boutons d'action selon l'état (actionsFor, fonction PURE d'app.js extraite du fichier servi — la page n'est pas un
// module) : absente quand l'action n'a pas de sens, grisée avec sa raison quand elle en aura plus tard, UNE principale.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor');
type Act = { id: string; label: string; title: string; primary: boolean; disabled: boolean; why: string | null };
const actionsFor = new Function('const T = (fr, en) => fr;' + src + '\nreturn actionsFor;')() as (it: object, ctx?: object) => Act[];

const ids = (l: Act[]) => l.map((a) => a.id);
const main = (l: Act[]) => l.filter((a) => a.primary).map((a) => a.id);
const get = (l: Act[], id: string) => l.find((a) => a.id === id)!;
const open = (status: string, more: object = {}) => ({ kind: 'open', key: 'k', status, state: status, ...more });

describe('actionsFor : session ouverte', () => {
  test('inactive : tout est jouable, l’onglet est le geste principal', () => {
    const l = actionsFor(open('idle'));
    expect(ids(l)).toEqual(['focus', 'copy', 'ref', 'fav', 'folder', 'delegate', 'followUp', 'fork', 'write', 'unread', 'later1h', 'later3h', 'laterDay', 'close', 'relaunch', 'handoff', 'delegation', 'handoffAuto', 'detach', 'merge']);
    expect(main(l)).toEqual(['focus']);
    // Déjà remise à plus tard : un seul geste, l'annuler ; au travail : rien à remettre.
    expect(ids(actionsFor(open('idle'), { snoozed: true })).filter((i: string) => i.startsWith('later'))).toEqual(['laterOff']);
    expect(ids(actionsFor(open('busy'))).some((i: string) => i.startsWith('later'))).toBe(false);
    expect(l.every((a) => !a.disabled)).toBe(true);
    // « Remettre en non lue » : seulement pour un tour fini déjà vu ; en lecture seule, grisée comme les autres écritures.
    expect(ids(actionsFor(open('idle', { done: true })))).not.toContain('unread');
    expect(ids(actionsFor(open('busy')))).not.toContain('unread');
    // Commande en arrière-plan : seulement une fois vue (elle a alors quitté « À traiter »).
    expect(ids(actionsFor(open('shell')))).not.toContain('unread');
    expect(ids(actionsFor(open('shell', { shellSeen: true })))).toContain('unread');
    expect(get(actionsFor(open('idle'), { canWrite: false }), 'unread').disabled).toBe(true);
  });
  test('« Vu » : tour fini pas lu, commande en arrière-plan pas vue, ou réponse attendue — sinon absent', () => {
    expect(ids(actionsFor(open('idle', { done: true }))).slice(0, 2)).toEqual(['focus', 'seen']);
    expect(ids(actionsFor(open('shell')))).toContain('seen');
    expect(ids(actionsFor(open('idle', { owed: true })))).toContain('seen');
    expect(get(actionsFor(open('idle', { owed: true })), 'seen').title).toContain('Rien à répondre');
    expect(ids(actionsFor(open('idle')))).not.toContain('seen');
    expect(ids(actionsFor(open('shell', { shellSeen: true })))).not.toContain('seen');
    expect(get(actionsFor(open('idle', { done: true }), { canWrite: false }), 'seen').disabled).toBe(true);
  });
  test('au travail : « Fermer et rouvrir » reste visible mais grisé, avec sa raison', () => {
    const r = get(actionsFor(open('busy')), 'relaunch');
    expect(r.disabled).toBe(true);
    expect(r.why).toBe('possible seulement quand la session est inactive');
  });
  test('au travail : « Interrompre » en vue, jamais principal ; absent au repos ; lecture seule : grisé', () => {
    const l = actionsFor(open('busy'));
    expect(ids(l).slice(0, 2)).toEqual(['focus', 'interrupt']);
    expect(get(l, 'interrupt')).toMatchObject({ label: '⏹ Interrompre', primary: false, disabled: false });
    expect(ids(actionsFor(open('idle')))).not.toContain('interrupt');
    expect(ids(actionsFor(open('waiting')))).not.toContain('interrupt');
    expect(get(actionsFor(open('busy'), { remote: true, canWrite: false }), 'interrupt')).toMatchObject({ disabled: true, why: 'lecture seule à distance' });
  });
  test('onglet introuvable et session inactive : la relance devient LA principale (une seule)', () => {
    const l = actionsFor(open('idle'), { noTab: true });
    expect(main(l)).toEqual(['relaunch']);
  });
  test('onglet introuvable mais session au travail : relance impossible, on retente l’onglet', () => {
    expect(main(actionsFor(open('busy'), { noTab: true }))).toEqual(['focus']);
  });
  test('à distance : pas d’« Afficher l’onglet » (l’onglet est sur le poste) ; lecture seule : écritures grisées', () => {
    expect(ids(actionsFor(open('idle'), { remote: true }))).not.toContain('focus');
    const ro = actionsFor(open('idle'), { remote: true, canWrite: false });
    expect(get(ro, 'close')).toMatchObject({ disabled: true, why: 'lecture seule à distance' });
    expect(get(ro, 'copy').disabled).toBe(false);
    expect(main(ro)).toEqual([]);
  });
  test('passation : grisée au travail ; la case « auto » dit son état ; lecture seule : grisées', () => {
    expect(get(actionsFor(open('busy')), 'handoff')).toMatchObject({ disabled: true, why: 'possible seulement quand la session est inactive' });
    expect(get(actionsFor(open('idle')), 'handoff').disabled).toBe(false);
    // Détacher un sujet : aussi au travail ou devant une question (copie de la conversation, sans note) ; pas ailleurs.
    for (const st of ['idle', 'busy', 'waiting']) expect(get(actionsFor(open(st)), 'detach').disabled, st).toBeFalsy();
    expect(get(actionsFor(open('busy')), 'detach').title).toMatch(/COPIE de cette conversation/);
    expect(get(actionsFor(open('shell')), 'detach')).toMatchObject({ disabled: true, why: 'possible quand la session est inactive ou au travail' });
    expect(get(actionsFor(open('idle')), 'handoffAuto').label).toBe('⟳ Passation auto : non');
    expect(get(actionsFor(open('idle'), { handoffAuto: true }), 'handoffAuto')).toMatchObject({ label: '⟳ Passation auto : oui', on: true });
    const ro = actionsFor(open('idle'), { remote: true, canWrite: false });
    expect(get(ro, 'handoff').disabled).toBe(true); expect(get(ro, 'handoffAuto').disabled).toBe(true);
  });
  test('favori : libellé selon l’état', () => {
    expect(get(actionsFor(open('idle', { fav: true })), 'fav').label).toBe('★ Favori');
    expect(get(actionsFor(open('idle')), 'fav').label).toBe('☆ Favori');
  });
});

describe('actionsFor : fermeture en cours', () => {
  test('le bouton le dit, grisé, et ne se repropose pas', () => {
    expect(get(actionsFor(open('idle'), { closing: true }), 'close')).toMatchObject({ label: 'Fermeture en cours…', disabled: true, busy: true, primary: false });
    expect(get(actionsFor(open('idle')), 'close').disabled).toBe(false);
  });
});

describe('actionsFor : autres cas', () => {
  test('fermée : rouvrir en principal, masquer / ré-afficher, ni fermer ni relancer', () => {
    const l = actionsFor({ kind: 'closed', key: 'k' });
    expect(ids(l)).toEqual(['reopen', 'copy', 'ref', 'fav', 'folder', 'followUp', 'fork', 'write', 'hide']);
    expect(main(l)).toEqual(['reopen']);
    expect(get(actionsFor({ kind: 'closed', key: 'k', hidden: true }), 'hide').label).toBe('Ré-afficher dans la liste');
  });
  test('fermée, réouverture en cours : le bouton le dit, grisé, et ne se repropose pas', () => {
    const l = actionsFor({ kind: 'closed', key: 'k' }, { reopening: true });
    expect(get(l, 'reopen')).toMatchObject({ label: 'Réouverture en cours…', disabled: true, busy: true, primary: false });
    expect(ids(l)).toEqual(['reopen', 'copy', 'ref', 'fav', 'folder', 'followUp', 'fork', 'write', 'hide']);
  });
  test('automate sans terminal : seulement le favori et le dossier, aucune principale', () => {
    const l = actionsFor(open('busy', { headless: true }));
    expect(ids(l)).toEqual(['fav', 'folder']);
    expect(main(l)).toEqual([]);
  });
  test('run du lanceur : « Reprendre » seulement une fois terminé et s’il a une session', () => {
    const sid = '11111111-2222-3333-4444-555555555555';
    expect(ids(actionsFor({ kind: 'run', key: 'hd:1', run: { running: true, sessionId: sid } }))).toEqual(['launcher']);
    const done = actionsFor({ kind: 'run', key: 'hd:1', run: { running: false, sessionId: sid } });
    expect(ids(done)).toEqual(['resume', 'launcher']);
    expect(main(done)).toEqual(['resume']);
    expect(ids(actionsFor({ kind: 'run', key: 'hd:1', run: { running: false, sessionId: null } }))).toEqual(['launcher']);
  });
  test('run du lanceur rouvert dans un onglet : « Voir la session » en principal, plus de « Reprendre »', () => {
    const sid = '11111111-2222-3333-4444-555555555555';
    const l = actionsFor({ kind: 'run', key: 'hd:1', resumed: sid, run: { running: false, sessionId: sid } });
    expect(ids(l)).toEqual(['session', 'launcher']);
    expect(main(l)).toEqual(['session']);
    // Lire n'écrit rien : jouable à distance en lecture seule.
    expect(get(actionsFor({ kind: 'run', key: 'hd:1', resumed: sid, run: { running: false, sessionId: sid } }, { canWrite: false }), 'session').disabled).toBe(false);
  });
  test('run du lanceur dont le dossier de lancement a disparu : « Reprendre » grisé avec sa raison, plus de principale', () => {
    const sid = '11111111-2222-3333-4444-555555555555';
    const gone = actionsFor({ kind: 'run', key: 'hd:1', run: { running: false, sessionId: sid, cwdGone: true } });
    expect(ids(gone)).toEqual(['resume', 'launcher']);
    expect(get(gone, 'resume').disabled).toBe(true);
    expect(get(gone, 'resume').why).toContain('dossier de lancement de ce run n’existe plus');
    expect(main(gone)).toEqual([]);
    // Run en cours : rien à reprendre, que son dossier soit là ou non.
    expect(ids(actionsFor({ kind: 'run', key: 'hd:1', run: { running: true, sessionId: sid, cwdGone: true } }))).toEqual(['launcher']);
  });
  test('jamais plus d’une principale, jamais une principale grisée', () => {
    for (const st of ['idle', 'busy', 'waiting', 'shell'])
      for (const ctx of [{}, { noTab: true }, { remote: true }, { canWrite: false }]) {
        const l = actionsFor(open(st), ctx);
        expect(l.filter((a) => a.primary).length).toBeLessThanOrEqual(1);
        expect(l.some((a) => a.primary && a.disabled)).toBe(false);
      }
  });
});
