// Page : ce que fait le clic sur une ligne des notifications (notifClick : PURE, extraite de app.js et exécutée seule).
// Une session fermée depuis la notification est rouverte, sauf pour ce que le serveur a fait seul et en lecture seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction notifClick\(nf, it, write\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('notifClick introuvable dans la page');
const notifClick = new Function(`${m[0]}; return notifClick;`)() as (nf: object, it: object | null, write: boolean) => string;

const SID = '11111111-1111-1111-1111-111111111111';
const nf = (o: object = {}) => ({ kind: 'done', sessionId: SID, title: 'Sujet a terminé', ...o });
const open = { kind: 'open', key: SID }, closed = { kind: 'closed', key: SID };

describe('clic sur une notification', () => {
  test('session ouverte : affichée', () => {
    expect(notifClick(nf(), open, true)).toBe('select');
    expect(notifClick(nf({ kind: 'auto' }), open, false)).toBe('select');
    expect(notifClick(nf(), { kind: 'peer', key: SID }, true)).toBe('select');
  });
  test('session fermée depuis : rouverte, qu’elle soit encore listée ou non', () => {
    for (const kind of ['done', 'waiting', 'deploy']) {
      expect(notifClick(nf({ kind }), closed, true)).toBe('reopen');
      expect(notifClick(nf({ kind }), null, true)).toBe('reopen');
    }
  });
  test('ce que le serveur a fait seul (« fermée automatiquement »…) : affichée, jamais rouverte', () => {
    expect(notifClick(nf({ kind: 'auto' }), closed, true)).toBe('select');
    expect(notifClick(nf({ kind: 'auto' }), null, true)).toBe('gone');
  });
  test('lecture seule : affichée si elle est listée, rien à rouvrir', () => {
    expect(notifClick(nf(), closed, false)).toBe('select');
    expect(notifClick(nf(), null, false)).toBe('gone');
  });
  test('passe, run, lanceur : leur écran, comme avant ; connexion ou notification sans session : rien', () => {
    expect(notifClick(nf({ kind: 'automation', pass: 'auto:1' }), null, true)).toBe('pass');
    expect(notifClick(nf({ kind: 'launcher', sessionId: null, hd: '111111' }), null, true)).toBe('run');
    expect(notifClick(nf({ kind: 'launcher', sessionId: null }), null, true)).toBe('launcher');
    expect(notifClick(nf({ kind: 'connection', sessionId: null }), null, true)).toBe('none');
    for (const kind of ['event', 'launch', 'handoff']) expect(notifClick(nf({ kind, sessionId: null }), null, true)).toBe('none');
  });
  test('tâche sans terminal : sa ligne, jamais une session rouverte dans un terminal', () => {
    expect(notifClick(nf({ kind: 'headless' }), null, true)).toBe('task');
    expect(notifClick(nf({ kind: 'headless' }), null, false)).toBe('task');
    expect(notifClick(nf({ kind: 'headless' }), open, true)).toBe('task');   // reprise dans un terminal depuis : la tâche y renvoie
    expect(notifClick(nf({ kind: 'headless', sessionId: null }), null, true)).toBe('none');
  });
});
