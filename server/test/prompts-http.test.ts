// Prompts rapides sur un serveur Node réel (port de test, profil factice) : les recettes servies, le script de page du
// module, et les refus de la rédaction et du message direct qui ne lancent ni modèle ni veilleur.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildFixture, call, post, startServer, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv;
beforeAll(async () => {
  fx = await buildFixture();
  const file = join(fx.root, 'sessions-desk-config.json'), cfg = JSON.parse(readFileSync(file, 'utf8'));
  cfg.modules.prompts = { recipes: [{ id: 'reformuler', label: 'Reformuler', output: 'text', instruction: 'Reformule ce texte.' }] };
  writeFileSync(file, JSON.stringify(cfg));
  s = await startServer('node', fx);
}, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

describe('module « prompts » allumé', () => {
  test('l’état le dit, les recettes sont servies sans leur consigne, la page reçoit le script du module', async () => {
    expect((await call(s, '/api/state')).json().modules.prompts).toBe(true);
    const r = await call(s, '/api/prompts');
    expect(r.json().recipes.map((x: { id: string; output: string }) => [x.id, x.output])).toEqual([['teams-message', 'teams'], ['reformuler', 'text']]);
    expect(r.body).not.toContain('Reformule ce texte');
    expect((await call(s, '/prompts.js')).body).toContain('async function openPrompts()');
    expect((await call(s, '/')).body).toContain('id="promptsbtn"');
  });
  test('rédaction : un POST de la page seulement ; recette inconnue et demande vide dites sans appeler le modèle', async () => {
    expect((await call(s, '/api/prompts-draft')).code).toBe(403);
    expect((await call(s, '/api/prompts-draft', { method: 'POST', origin: null, body: '{}' })).code).toBe(403);
    expect((await call(s, '/api/prompts-draft', { method: 'POST', origin: 'https://ailleurs.example.com', body: '{}' })).code).toBe(403);
    expect((await post(s, '/api/prompts-draft', { id: 'absente', input: 'x' })).json().error).toMatch(/recette inconnue/);
    expect((await post(s, '/api/prompts-draft', { id: 'reformuler', input: '  ' })).json()).toEqual({ error: 'demande vide' });
    expect((await post(s, '/api/prompts-draft', [])).code).toBe(400);
  });
  test('classe d’une tâche : un POST de la page seulement ; message vide dit sans appeler le modèle', async () => {
    expect((await call(s, '/api/task-class')).code).toBe(403);
    expect((await call(s, '/api/task-class', { method: 'POST', origin: null, body: '{}' })).code).toBe(403);
    expect((await call(s, '/api/task-class', { method: 'POST', origin: 'https://ailleurs.example.com', body: '{}' })).code).toBe(403);
    expect((await post(s, '/api/task-class', { text: '  ' })).json()).toEqual({ error: 'premier message vide : rien à classer' });
    expect((await post(s, '/api/task-class', [])).code).toBe(400);
  });
  test('message direct : un POST de la page seulement ; une demande douteuse est refusée sans lancer le veilleur', async () => {
    expect((await call(s, '/api/teams-direct')).code).toBe(403);
    expect((await call(s, '/api/teams-direct', { method: 'POST', origin: null, body: '{}' })).code).toBe(403);
    expect((await post(s, '/api/teams-direct', { to: 'Camille Martin', text: 'Bonjour' })).json()).toEqual({ error: 'demande invalide' });
    expect((await post(s, '/api/teams-direct', { to: 'camille.martin@example.com', text: ' ' })).json()).toEqual({ error: 'demande invalide' });
  });
  test('annuaire : un POST de la page seulement ; réglage éteint, il le dit sans lancer le veilleur', async () => {
    expect((await call(s, '/api/teams-people')).code).toBe(403);
    expect((await call(s, '/api/teams-people', { method: 'POST', origin: null, body: '{}' })).code).toBe(403);
    expect((await post(s, '/api/teams-people', {})).json()).toEqual({ off: true, at: 0, people: [], error: null });
  });
});
