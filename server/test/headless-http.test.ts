// Routes des tâches sans terminal sur un serveur Node réel (port de test, profil factice) : module éteint, aucune
// n'existe ; allumé, l'état le dit, la liste se lit (à distance aussi, par le propriétaire seulement) et les actions
// passent les contrôles d'une action. Le serveur de test tourne en --no-background : il ne tient pas les tâches, donc
// rien n'est jamais lancé — ni `claude`, ni onglet.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { headlessRefusal } from '../src/http.ts';
import { PEER_HEADER } from '../src/peers.ts';
import { HAND_HEADER } from '../src/reboot-planned.ts';
import { buildFixture, call, post, startServer, TS_ORIGIN, TS_OWNER, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv | null = null;
beforeAll(async () => { fx = await buildFixture(); }, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

const READS = ['/api/headless', '/api/headless/file?id=aaaaaaaa-0000-0000-0000-000000000001&name=report.md'];
const WRITES = ['/api/headless/new', '/api/headless/stop', '/api/headless/seen', '/api/headless/resume', '/api/headless/answer'];
const ID = 'aaaaaaaa-0000-0000-0000-00000000dead';
const STUCK = 'aaaaaaaa-0000-0000-0000-00000000b10c';
const owner = { 'tailscale-user-login': TS_OWNER, 'x-forwarded-for': '100.64.0.1' };
const intrus = { 'tailscale-user-login': 'intrus@example.com', 'x-forwarded-for': '100.64.0.2' };

describe('refus d’un geste de terminal sur une session sans terminal', () => {
  test('une tâche à la demande se pilote depuis l’écran « Sans terminal » ; un automate, depuis son lanceur', () => {
    expect(headlessRefusal(true)).toMatch(/tâche sans terminal.*écran « Sans terminal »/);
    expect(headlessRefusal(false)).toMatch(/automate sans terminal.*depuis son lanceur/);
  });
});

describe('module « headless » éteint', () => {
  test('aucune de ses routes n\'existe : 404, comme une route inconnue', async () => {
    s = await startServer('node', fx);
    expect((await call(s, '/api/state')).json().modules.headless).toBe(false);
    for (const p of READS) expect((await call(s, p)).code, p).toBe(404);
    for (const p of WRITES) expect((await post(s, p, { id: ID, kind: 'read', text: 'x' })).code, p).toBe(404);
    // Sans automate déclaré, l'arrêt d'une passe n'existe pas non plus.
    expect((await post(s, '/api/automations/stop', { id: 'couts' })).code).toBe(404);
    // Demandé par un autre poste du propriétaire (relais) : la même réponse — c'est elle qui fait dire « non proposé sur ce poste ».
    const relayed = { origin: TS_ORIGIN, headers: { ...owner, [PEER_HEADER]: '1' } };
    expect((await call(s, '/api/headless', { headers: relayed.headers })).code).toBe(404);
    expect((await post(s, '/api/headless/new', { kind: 'read', text: 'x' }, relayed)).code).toBe(404);
    await s.stop(); s = null;
  }, 60000);
});

describe('module « headless » allumé', () => {
  beforeAll(async () => {
    const file = join(fx.root, 'sessions-desk-config.json'), cfg = JSON.parse(readFileSync(file, 'utf8'));
    cfg.claudeArgs = '--effort high --append-system-prompt ligne-secrete';
    // Une tâche laissée par le serveur principal : elle bute sur une question (ce serveur de test lit son dossier).
    const tasks = join(fx.root, 'taches'); mkdirSync(join(tasks, STUCK), { recursive: true });
    writeFileSync(join(tasks, STUCK, 'task.json'), JSON.stringify({ v: 1, id: STUCK, kind: { id: 'ticket', label: 'Créer un ticket', icon: '🎫' }, text: 'Rattache la demande au bon ticket.', cwd: fx.work, model: '', by: 'page', notify: false,
      startedAt: Date.now() - 600000, timeoutMs: 600000, pid: null, state: 'blocked', endedAt: Date.now() - 540000, summary: 'deux tickets voisins', question: 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', costUsd: 0.04,
      turns: [{ question: 'Dans quel projet ?', answer: 'Le projet de test.', askedAt: Date.now() - 580000, answeredAt: Date.now() - 570000, by: 'remote' }] }));
    cfg.modules.headless = { root: tasks, kinds: [
      { id: 'ticket', label: 'Créer un ticket', icon: '🎫', cwd: fx.work, args: ['--tools', 'Read', '--mcp-config', join(fx.root, 'mcp-secret.json'), '--strict-mcp-config', '--permission-prompts', 'none'], can: 'créer des tickets' },
      { id: 'large', label: 'Trop large', cwd: fx.work, args: ['--dangerously-skip-permissions'] },
    ] };
    // Un automate « prompt » et un script planifié : la route d'arrêt d'une passe (écran « Sans terminal ») existe.
    cfg.modules.automations = [
      { id: 'couts', label: 'Coûts', history: join(fx.root, 'auto', 'couts.jsonl'), runs: join(fx.root, 'auto', 'runs'), run: { promptFile: join(fx.root, 'auto', 'couts.md'), cwd: fx.work } },
      { id: 'menage', label: 'Ménage', history: join(fx.root, 'auto', 'menage.jsonl') },
    ];
    writeFileSync(file, JSON.stringify(cfg));
    s = await startServer('node', fx);
  }, 60000);

  test('arrêter une passe : une action de ce poste — refusée sans rien arrêter ici (serveur qui ne lance pas), jamais relayée', async () => {
    const view = (await call(s!, '/api/automations')).json();
    expect(view.automations.map((a: { id: string; prompt: boolean }) => [a.id, a.prompt])).toEqual([['couts', true], ['menage', false]]);
    expect((await post(s!, '/api/automations/stop', { id: 'inconnu' })).code).toBe(404);
    expect((await post(s!, '/api/automations/stop', { id: 'menage' })).code).toBe(400);          // un script planifié ne s'arrête pas d'ici
    const r = await post(s!, '/api/automations/stop', { id: 'couts' });                          // --no-background : ce serveur ne tient pas les passes
    expect(r.code).toBe(409); expect(r.json().error).toMatch(/indisponible|cannot stop/);
    expect((await post(s!, '/api/automations/stop', 'pas un objet' as unknown as Record<string, unknown>)).code).toBe(400);
    // Vers un autre poste : la route n'est pas de celles que le relais connaît, l'ordre est refusé avant tout relais.
    expect((await post(s!, '/api/peer/poste/automations/stop', { id: 'couts' })).code).toBe(403);
  });

  test('l\'état le dit, et nomme le type refusé avec sa raison', async () => {
    const st = (await call(s!, '/api/state')).json();
    expect(st.modules.headless).toBe(true);
    expect(st.configWarnings.join('\n')).toMatch(/modules\.headless\.kinds, type « large » refusé : --dangerously-skip-permissions/);
  });
  test('la liste : les types sans leurs options, le type refusé, et pourquoi ce serveur ne lance pas', async () => {
    const r = await call(s!, '/api/headless');
    expect(r.code).toBe(200);
    const v = r.json();
    expect(v).toMatchObject({ canRun: false, peak: 0, refused: [{ id: 'large', why: expect.stringMatching(/ne saute jamais/) }] });
    // La tâche qui bute : sa question, ses tours, et pourquoi on n'y répond pas d'ici (ce serveur ne lance pas).
    expect(v.tasks).toHaveLength(1);
    expect(v.tasks[0]).toMatchObject({ id: STUCK, state: 'blocked', question: 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', turnAt: null, worked: 0,
      turns: [{ question: 'Dans quel projet ?', answer: 'Le projet de test.', by: 'remote' }], answer: { can: false, why: expect.stringMatching(/serveur principal/) } });
    expect(v.why).toMatch(/serveur principal/);
    expect(v.kinds.map((k: { id: string }) => k.id)).toEqual(['session', 'read', 'ticket']);
    // « Comme une session », en premier : ce qu'elle peut, jamais ses options ni la ligne `claudeArgs` du poste.
    expect(v.kinds[0]).toEqual({ id: 'session', label: 'Comme une session', icon: expect.any(String), cwdChoice: true, model: '', builtin: true, can: expect.stringMatching(/sans qu'on la voie/),
      tools: ['comme une session ouverte depuis la page : réglages, outils et connecteurs du poste', 'mode auto : personne n\'approuve en route, ce que le mode refuse est refusé'] });
    expect(r.body).not.toMatch(/ligne-secrete|append-system-prompt|"args"/);
    expect(v.kinds[2]).toEqual({ id: 'ticket', label: 'Créer un ticket', icon: '🎫', tools: ['outils : Read', 'serveurs MCP déclarés'], can: 'créer des tickets', cwdChoice: false, model: '', builtin: false });
    expect(r.body).not.toContain('mcp-secret'); expect(r.body).not.toContain('--permission-prompts');
    expect((await call(s!, '/api/headless?hours=720')).code).toBe(200);
    // En anglais quand la page le demande.
    expect((await call(s!, '/api/headless', { headers: { 'x-sd-lang': 'en' } })).json().kinds.slice(0, 2)).toMatchObject([{ label: 'Like a session', tools: expect.arrayContaining(['auto mode: nobody approves on the way, what the mode refuses is refused']) }, { label: 'Free, read only', tools: expect.arrayContaining(['tools: Read, Grep, Glob']) }]);
  });
  test('lecture à distance : le propriétaire seulement ; un fichier inconnu ou mal nommé n\'est pas servi', async () => {
    expect((await call(s!, '/api/headless', { headers: owner })).code).toBe(200);
    expect((await call(s!, '/api/headless', { headers: intrus })).code).toBe(403);
    expect((await call(s!, READS[1]!, { headers: owner })).code).toBe(404);
    expect((await call(s!, `/api/headless/file?id=${ID}&name=task.json`)).code).toBe(403);
    expect((await call(s!, `/api/headless/file?id=${ID}&name=..%5C..%5Cconfig.json`)).code).toBe(403);
  });
  test('actions : un POST de la page seulement ; ce serveur ne tient pas les tâches, il le dit et ne lance rien', async () => {
    for (const p of WRITES) {
      expect((await call(s!, p)).code, p).toBe(403);
      expect((await call(s!, p, { method: 'POST', origin: null, body: '{}' })).code, p).toBe(403);
      expect((await call(s!, p, { method: 'POST', origin: 'https://ailleurs.example.com', body: '{}' })).code, p).toBe(403);
      expect((await post(s!, p, [])).code, p).toBe(400);
      expect((await post(s!, p, {}, { origin: TS_ORIGIN, headers: intrus })).code, p).toBe(403);
    }
    const fresh = await post(s!, '/api/headless/new', { kind: 'read', text: 'Quelles routes ne sont pas testées ?', cwd: fx.work, by: 'page' });
    expect(fresh.code).toBe(409); expect(fresh.json().error).toMatch(/serveur principal/);
    for (const p of ['/api/headless/stop', '/api/headless/seen', '/api/headless/resume']) expect((await post(s!, p, { id: ID })).code, p).toBe(409);
    expect((await call(s!, '/api/headless')).json().tasks.map((t: { id: string }) => t.id)).toEqual([STUCK]);
  });
  test('répondre : 404 pour une tâche inconnue ; 409 avec la raison quand la réponse ne peut pas partir — et rien ne change', async () => {
    const before = readFileSync(join(fx.root, 'taches', STUCK, 'task.json'), 'utf8');
    const unknown = await post(s!, '/api/headless/answer', { id: ID, text: 'Le second.' });
    expect(unknown.code).toBe(404); expect(unknown.json().error).toMatch(/inconnue/);
    expect((await post(s!, '/api/headless/answer', { text: 'Le second.' })).code).toBe(404);          // sans identifiant
    const held = await post(s!, '/api/headless/answer', { id: STUCK, text: 'Le second : HD-222222.' });
    expect(held.code).toBe(409); expect(held.json().error).toMatch(/serveur principal/);           // --no-background : ce serveur ne lance rien
    // La provenance ne se lit pas dans la demande, et un champ de plus n'y change rien.
    expect((await post(s!, '/api/headless/answer', { id: STUCK, text: 'x', by: 'page', kind: 'read', args: ['--tools', 'Bash'] })).code).toBe(409);
    // Le propriétaire, à distance : mêmes réponses ; un autre membre du tailnet : refusé avant tout.
    expect((await post(s!, '/api/headless/answer', { id: ID, text: 'x' }, { origin: TS_ORIGIN, headers: owner })).code).toBe(404);
    expect((await post(s!, '/api/headless/answer', { id: STUCK, text: 'x' }, { origin: TS_ORIGIN, headers: owner })).code).toBe(409);
    expect((await post(s!, '/api/headless/answer', { id: STUCK, text: 'x' }, { origin: TS_ORIGIN, headers: intrus })).code).toBe(403);
    expect(readFileSync(join(fx.root, 'taches', STUCK, 'task.json'), 'utf8')).toBe(before);
  });
  test('vers un autre poste : un poste inconnu n\'existe pas ; une demande déjà relayée ne l\'est pas une seconde fois', async () => {
    for (const p of READS) expect((await call(s!, '/api/peer/inconnu' + p.slice(4))).code, p).toBe(404);
    for (const p of WRITES) expect((await post(s!, '/api/peer/inconnu' + p.slice(4), { id: ID, kind: 'read', text: 'x' })).code, p).toBe(404);
    for (const p of WRITES) expect((await post(s!, '/api/peer/inconnu' + p.slice(4), { id: ID }, { headers: { [PEER_HEADER]: '1' } })).code, p).toBe(403);
    // À distance : le propriétaire seulement, pour un relais comme pour le reste.
    expect((await call(s!, '/api/peer/inconnu/headless', { headers: intrus })).code).toBe(403);
    expect((await post(s!, '/api/peer/inconnu/headless/new', { kind: 'read', text: 'x' }, { origin: TS_ORIGIN, headers: intrus })).code).toBe(403);
    // Une route de plus sous headless/ n'est pas un relais : ce n'est pas une action de ce serveur, elle est refusée.
    expect((await post(s!, '/api/peer/inconnu/headless/args', {})).code).toBe(403);
  });
  test('reçu d\'un autre poste (relais) : les règles d\'accès distant de CE poste s\'appliquent — son propriétaire, avec son origine', async () => {
    const relayed = { ...owner, [PEER_HEADER]: '1', [HAND_HEADER]: '1' };
    // Lectures : le propriétaire passe, un autre membre du tailnet non.
    expect((await call(s!, '/api/headless', { headers: relayed })).code).toBe(200);
    expect((await call(s!, '/api/headless', { headers: { ...intrus, [PEER_HEADER]: '1' } })).code).toBe(403);
    for (const p of WRITES) {
      const body = p.endsWith('/new') ? { kind: 'read', text: 'x', cwd: fx.work } : { id: p.endsWith('/answer') ? STUCK : ID, text: 'x' };
      // Passe les contrôles d'accès et arrive au module, qui répond (ce serveur de test ne tient pas les tâches : 409).
      expect((await post(s!, p, body, { origin: TS_ORIGIN, headers: relayed })).code, p).toBe(409);
      expect((await post(s!, p, body, { origin: TS_ORIGIN, headers: { ...intrus, [PEER_HEADER]: '1' } })).code, p).toBe(403);
      expect((await post(s!, p, body, { origin: 'https://ailleurs.example.com', headers: relayed })).code, p).toBe(403);
    }
  });
  test('redémarrage prévu : une tâche neuve est refusée avant tout', async () => {
    const page = { headers: { 'sec-fetch-site': 'same-origin' } };
    await post(s!, '/api/reboot-planned', { on: true }, page);
    const r = await post(s!, '/api/headless/new', { kind: 'read', text: 'x', cwd: fx.work }, page);
    expect(r.code).toBe(409); expect(r.json()).toMatchObject({ rebootPlanned: true });
    // Relayée d'un autre poste, tapée dans SA page : refusée aussi, comme reprendre dans un terminal ; arrêter et « Vu » passent la garde.
    const relayed = { origin: TS_ORIGIN, headers: { ...owner, [PEER_HEADER]: '1', [HAND_HEADER]: '1' } };
    for (const p of ['/api/headless/new', '/api/headless/resume', '/api/headless/answer']) expect((await post(s!, p, { kind: 'read', text: 'x', cwd: fx.work, id: ID }, relayed)).json(), p).toMatchObject({ rebootPlanned: true });
    // Une réponse relance un process : refusée comme une tâche neuve, de la page de ce poste aussi.
    const a = await post(s!, '/api/headless/answer', { id: STUCK, text: 'Le second.' }, page);
    expect(a.code).toBe(409); expect(a.json()).toMatchObject({ rebootPlanned: true });
    for (const p of ['/api/headless/stop', '/api/headless/seen']) expect((await post(s!, p, { id: ID }, relayed)).json(), p).not.toHaveProperty('rebootPlanned');
    await post(s!, '/api/reboot-planned', { on: false }, page);
  });
});
