// Les routes du module « teams » hors de http.ts (teams-http.ts) : ce que `TeamsHttp.handle` répond sur un dossier
// d'état vide, les demandes qu'il refuse sans rien lancer, et ce qu'il ne fait pas quand le module est éteint.
// Aucun de ces cas ne lance le veilleur : il posterait pour de vrai.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { TEAMS_ROUTES, TeamsHttp } from '../src/teams-http.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-teams-http-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function make(on = true): { t: TeamsHttp; changed: () => number } {
  let n = 0;
  const dir = mkdtempSync(join(root, 'd-'));
  const t = new TeamsHttp({ dir: () => dir, on: () => on, primary: false, claude: join(dir, 'claude'), configFile: join(dir, 'config.json'),
    folders: async () => [{ path: 'C:\\code\\depot' }], changed: () => { n++; } });
  return { t, changed: () => n };
}
const none = new URLSearchParams();
const body = (v: unknown) => async (): Promise<unknown> => v;
const INVALID = { error: 'demande invalide' };

describe('TeamsHttp : les routes du module teams', () => {
  test('les routes du module, et elles seules', () => {
    expect([...TEAMS_ROUTES].sort()).toEqual(['/api/teams-conversations', '/api/teams-digest', '/api/teams-graph', '/api/teams-link', '/api/teams-reply', '/api/teams-seen', '/api/teams-share', '/api/teams-thread', '/api/teams-validation-ticket', '/api/teams-wait']);
  });

  test('lectures sur un dossier d\'état vide : liste absente, fil inconnu', async () => {
    const { t } = make();
    expect(await t.handle('/api/teams-conversations', none, body(null))).toEqual({ status: 200, body: JSON.stringify({ at: 0, since: 0, rows: null }) });
    expect(await t.handle('/api/teams-thread', new URLSearchParams('chatId=19:abc@thread.v2'), body(null))).toEqual({ status: 404, body: '{}' });
  });

  test('ce que ce poste dit aux autres ; module éteint : aucune lecture Teams lancée pour un autre poste', async () => {
    expect(JSON.parse((await make().t.handle('/api/teams-share', none, body(null))).body)).toMatchObject({ v: 1, sent: [], mailSent: [], waits: [], read: {} });
    expect(await make(false).t.graph('{"items":[]}')).toEqual({ status: 404, body: '{}' });
  });

  test('corps illisible ⇒ 400, sans rien changer', async () => {
    const { t, changed } = make();
    for (const p of ['/api/teams-wait', '/api/teams-validation-ticket', '/api/teams-reply', '/api/teams-digest', '/api/teams-link', '/api/teams-seen']) {
      expect(await t.handle(p, none, body(null)), p).toEqual({ status: 400, body: '{}' });
    }
    expect(changed()).toBe(0);
  });

  test('demande invalide ⇒ erreur lisible, rien de lancé ; le résumé gardé est à relire', async () => {
    const { t, changed } = make();
    const cases: [string, unknown][] = [
      ['/api/teams-wait', { action: 'supprimer', sessionId: 'aaaa-1111', messageId: '123' }],
      ['/api/teams-wait', { action: 'remind', sessionId: '../x', messageId: '123' }],
      ['/api/teams-reply', { chatId: '19:abc@thread.v2', text: '   ' }],
      ['/api/teams-reply', { chatId: 'pas un chat', text: 'bonjour' }],
      ['/api/teams-digest', { action: 'send', chatId: '19:abc@thread.v2', items: [] }],
      ['/api/teams-digest', { action: 'send', chatId: 'pas un chat', items: [{ messageId: '1234567', line: 'x' }] }],
      ['/api/teams-link', { action: 'attach', chatId: 'pas un chat', sessionId: 'aaaa-1111' }],
      ['/api/teams-link', { action: 'attach', chatId: '19:abc@thread.v2', sessionId: 'pas une session !' }],
      ['/api/teams-seen', { action: 'autre', chatId: '*', at: 1 }],
      ['/api/teams-validation-ticket', { sessionId: 'pas une session !', q: 'Q1', hd: 'HD-111111' }],
      ['/api/teams-validation-ticket', { sessionId: 'aaaa-1111', q: 'Q1', hd: '  ' }],
    ];
    for (const [p, j] of cases) expect(await t.handle(p, none, body(j)), p + ' ' + JSON.stringify(j)).toEqual({ status: 200, body: JSON.stringify(INVALID) });
    expect(changed()).toBe(cases.length);
  });

  test('ticket d\'une décision : un identifiant de session réel passe le contrôle de forme', async () => {
    const { t } = make();
    const r = await t.handle('/api/teams-validation-ticket', none, body({ sessionId: 'aaaaaaaa-1111-4222-8333-444444444444', q: 'Q1', hd: 'HD-111111' }));
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body).error).not.toBe('demande invalide');
  });

  test('fil confié à une nouvelle session : le dossier doit être un de ceux proposés', async () => {
    const { t } = make();
    const r = await t.handle('/api/teams-link', none, body({ action: 'attach', chatId: 'pas un chat', sessionId: 'new', cwd: 'C:\\ailleurs' }));
    expect(JSON.parse(r.body)).toEqual({ error: 'dossier non proposé' });
  });

  test('module éteint : la passation ne déplace rien, la libération d\'une session ne lance rien', () => {
    const { t } = make(false);
    expect(t.follow('aaaa-1111', 'bbbb-2222', 1)).toBeNull();
    expect(() => t.kick({ sessions: [{ sessionId: 'aaaa-1111', status: 'idle' }], teams: { sessions: { 'aaaa-1111': [{ status: 'replied' }] } } }, 1)).not.toThrow();
  });

  test('serveur à côté (non principal) : aucune relance du veilleur, même avec une réponse à remettre', () => {
    const { t } = make(true);
    expect(() => t.kick({ sessions: [{ sessionId: 'aaaa-1111', status: 'idle' }], teams: { sessions: { 'aaaa-1111': [{ status: 'replied' }] } } }, 1)).not.toThrow();
    expect(() => t.kick({ sessions: 'x' }, 1)).not.toThrow();
  });
});
