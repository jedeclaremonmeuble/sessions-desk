// La demande derrière un run (en-tête du détail) : hdSummary (Get-LauncherHdSummary du .ps1) et lookupHd contre un
// FAUX lecteur de tickets (SD_LAUNCHER_TICKET_API) — jamais le vrai, qui lit un vrai outil de tickets.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { forgetHd, hdExchanges, hdSummary, lookupHd } from '../src/launcher.ts';
import { parseTickets } from '../src/tickets.ts';

// Le contrat de lecture de tickets.ts, sur un ticket fictif.
const TICKET = {
  id: 111111, title: 'Afficher le fuseau horaire', description: 'Le problème :\n\n  client en Chine', status: 'New', priority: 'Medium',
  createdAt: '2026-11-19T12:52:00.815874', assignee: 'abc', requester: 'MARTIN Camille',
  kind: 'Idee', domain: null, severity: null, clients: 1, teamsUrl: 'https://teams.microsoft.com/l/message/1',
  exchanges: [
    { id: 2, type: 'InternalNote', date: '2026-11-19T14:00:00', author: 'sam', requester: false, draft: false, teams: false, files: 0, text: 'Vu,\n\n\n\nje regarde  ' },
    { id: 1, type: 'PublicResponse', date: '2026-11-19T13:00:00', author: 'cmartin', requester: true, draft: false, teams: true, files: 1, text: 'Précision' },
    { id: 3, type: 'InternalNote', date: '2026-11-19T15:00:00', author: 'sam', draft: true, text: 'brouillon' },
  ],
};
describe('hdSummary : ce que l\'en-tête affiche, rien de plus', () => {
  test('le demandeur signe ses échanges ; description entière, paragraphes gardés', () => {
    expect(hdSummary(TICKET)).toEqual({
      hd: 111111, title: 'Afficher le fuseau horaire', requester: 'MARTIN Camille', createdAt: '2026-11-19T12:52:00.815874',
      status: 'New', priority: 'Medium', assignee: 'abc', kind: 'Idee', domain: null, severity: null, owners: [], clients: 1,
      teamsUrl: 'https://teams.microsoft.com/l/message/1', questionsUrl: null, description: 'Le problème :\n\n  client en Chine',
      exchanges: [
        { id: 1, type: 'PublicResponse', date: '2026-11-19T13:00:00', author: 'MARTIN Camille', requester: true, teams: true, files: 1, text: 'Précision' },
        { id: 2, type: 'InternalNote', date: '2026-11-19T14:00:00', author: 'sam', requester: false, teams: false, files: 0, text: 'Vu,\n\nje regarde' },
      ],
      prs: [],
    });
  });
  test('description longue gardée jusqu\'à 4000 caractères, lien Teams hors teams.microsoft.com écarté, demandeur inconnu = null', () => {
    expect(hdSummary({ ...TICKET, description: 'x'.repeat(1500) })!.description).toBe('x'.repeat(1500));
    expect(hdSummary({ ...TICKET, description: ' \r\n ' })!.description).toBeNull();
    const s = hdSummary({ ...TICKET, description: 'x'.repeat(5000), requester: ' ', teamsUrl: 'javascript:alert(1)', clients: null, kind: 7 })!;
    expect(String(s.description)).toHaveLength(4000);
    expect(String(s.description).endsWith('…')).toBe(true);
    expect(s.teamsUrl).toBeNull(); expect(s.requester).toBeNull(); expect(s.clients).toBe(0); expect(s.kind).toBeNull();
  });
  test('fil des questions : gardé sur teams.microsoft.com seulement, absent = null', () => {
    expect(hdSummary({ ...TICKET, questionsUrl: ' https://teams.microsoft.com/l/chat/1 ' })!.questionsUrl).toBe('https://teams.microsoft.com/l/chat/1');
    expect(hdSummary({ ...TICKET, questionsUrl: 'https://example.com/l/chat/1' })!.questionsUrl).toBeNull();
    expect(hdSummary({ ...TICKET, questionsUrl: 7 })!.questionsUrl).toBeNull();
  });
  test('PR liées au ticket : adresses de PR GitHub seulement, sans doublon', () => {
    const prs = ['https://github.com/exemple/depot/pull/42', 'https://github.com/exemple/depot/pull/42/', ' https://github.com/exemple/depot/pull/43 ',
      'https://github.com/exemple/depot/issues/1', 'javascript:alert(1)', 7, null];
    expect(hdSummary({ ...TICKET, prs })!.prs).toEqual(['https://github.com/exemple/depot/pull/42', 'https://github.com/exemple/depot/pull/43']);
    expect(hdSummary({ ...TICKET, prs: 'https://github.com/exemple/depot/pull/42' })!.prs).toEqual([]);
  });
  test('responsables du domaine : les personnes de rôle owner seulement, sans doublon', () => {
    const people = [{ name: 'MARTIN Camille', role: 'requester' }, { name: 'DURAND Alex', role: 'owner' }, { name: ' durand alex ', role: 'owner' },
      { name: 'PETIT Sam', role: 'owner' }, { name: 'LEROY Lou', role: 'follower' }, { name: '', role: 'owner' }, 'x', null];
    expect(hdSummary({ ...TICKET, domain: 'Export', people })!.owners).toEqual(['DURAND Alex', 'PETIT Sam']);
    expect(hdSummary({ ...TICKET, people: 'DURAND Alex' })!.owners).toEqual([]);
  });
  test('réponse inexploitable ⇒ null', () => {
    for (const j of [null, [], 'x', {}, { id: 0 }, { id: 'abc' }]) expect(hdSummary(j)).toBeNull();
  });
});

describe('hdExchanges : le fil de la demande', () => {
  test('brouillons et échanges vides écartés ; texte long coupé ; seuls les plus récents gardés', () => {
    expect(hdExchanges([{ id: 1, text: '  ' }, { id: 2, text: '', files: 1 }, { id: 4, text: '', files: -2 }, null, 'x'], null).map((r) => r.id)).toEqual([2]);
    expect(String(hdExchanges([{ id: 1, text: 'y'.repeat(5000) }], null)[0]!.text)).toHaveLength(4000);
    const many = Array.from({ length: 100 }, (_, k) => ({ id: k, date: `2026-11-19T10:${String(k % 60).padStart(2, '0')}:00`, text: 't' }));
    const kept = hdExchanges(many, null);
    expect(kept).toHaveLength(80);
    expect(kept[kept.length - 1]!.date).toBe('2026-11-19T10:59:00');
    expect(hdExchanges(undefined, null)).toEqual([]);
  });
});

describe('lookupHd : contre un faux lecteur de tickets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-hd-'));
  const api = join(dir, 'fake_tickets.py');
  writeFileSync(api, [
    'import json, sys, time',
    `open(${JSON.stringify(join(dir, 'calls.txt'))}, "a").write(" ".join(sys.argv[1:3]) + ";")`,
    'if sys.argv[2] == "555": time.sleep(0.5)',
    'if sys.argv[1:3] != ["ticket", sys.argv[2]] or "--max-chars" not in sys.argv: sys.exit(3)',
    'if sys.argv[2] == "404": print("introuvable", file=sys.stderr); sys.exit(1)',
    `print(json.dumps({**json.loads(${JSON.stringify(JSON.stringify(TICKET))}), "id": int(sys.argv[2])}, ensure_ascii=False))`,
  ].join('\n'));
  const env = { ...process.env, SD_LAUNCHER_TICKET_API: api };
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('lit la demande et en rend le résumé', async () => {
    const v = await lookupHd('123', env);
    expect(v.hd).toBe(123); expect(v.requester).toBe('MARTIN Camille'); expect(v.exchanges).toHaveLength(2);
  });
  test('demande oubliée pendant sa lecture (carte répondue) : la lecture d’avant n’est pas gardée', async () => {
    const reads = () => readFileSync(join(dir, 'calls.txt'), 'utf8').split(';').filter((l) => l === 'ticket 555').length;
    const flying = lookupHd('555', env);
    forgetHd('555');
    expect((await flying).hd).toBe(555);                    // rendue à qui l'a demandée
    await lookupHd('555', env);
    expect(reads()).toBe(2);                                // pas gardée : relue
    await lookupHd('555', env);
    expect(reads()).toBe(2);                                // celle d'après la réponse est gardée
  });
  test('échec de la lecture ⇒ erreur lisible ; numéro invalide ⇒ rien lancé', async () => {
    expect((await lookupHd('404', env)).error).toMatch(/demande illisible/);
    for (const hd of ['', '0', '12a', '../1', '1234567890']) expect(await lookupHd(hd, env)).toEqual({ error: 'demande invalide' });
  });
  test('commande tirée du module tickets (lookup) ; non configurée ⇒ erreur, rien lancé', async () => {
    const bare = { ...process.env }; delete bare.SD_LAUNCHER_CLI; delete bare.SD_LAUNCHER_TICKET_API;
    expect((await lookupHd('88', bare)).error).toMatch(/non configurée/);
    expect((await lookupHd('90', bare, parseTickets({ pattern: 'HD-(\\d+)', lookup: ['python', api, 'ticket', '{id}', '--max-chars', '9'] }))).requester).toBe('MARTIN Camille');
    expect((await lookupHd('91', bare, parseTickets({ pattern: 'HD-(\\d+)' }))).error).toMatch(/non configurée/);
  });
  test('script absent ⇒ erreur qui le nomme', async () => {
    expect((await lookupHd('77', { ...process.env, SD_LAUNCHER_TICKET_API: join(dir, 'absent.py') })).error).toMatch(/introuvable/);
  });
});
