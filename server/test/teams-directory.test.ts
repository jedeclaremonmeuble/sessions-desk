// Annuaire de l'organisation pour la boîte « Prompt rapide » (directoryPeople, directoryCatalog, teams-watcher.ts) :
// ce qui est gardé de ce que Graph rend, la lecture page après page et ses plafonds, la portée demandée au « login ».
// Graph est remplacé : rien n'est lu chez Microsoft.
import { describe, expect, test } from 'vitest';
import { PROTECTED } from '../src/config-edit.ts';
import { DIRECTORY_MAX, DIRECTORY_PAGES, defaultConfig, directoryCatalog, directoryPeople, loginScope } from '../src/teams-watcher.ts';

const ME = '11111111-1111-1111-1111-111111111111', NOW = Date.UTC(2026, 10, 20, 9, 0);
const id = (n: number) => `22222222-2222-2222-2222-${String(n).padStart(12, '0')}`;
const user = (n: number, displayName: string | null, userPrincipalName?: string) => ({ id: id(n), displayName, ...(userPrincipalName ? { userPrincipalName } : {}) });

describe('directoryPeople', () => {
  test('les comptes nommés de l’organisation, par ordre de nom ; ni soi, ni invité, ni compte sans nom, ni doublon', () => {
    const users = [user(1, '  Élodie   Durand ', 'Elodie.Durand@Example.com'), { id: ME.toUpperCase(), displayName: 'Moi' }, user(2, 'Camille Martin', 'camille.martin@example.com'),
      user(3, 'Invité', 'alex_ailleurs.example.org#EXT#@example.com'), user(4, null), user(5, '   '), user(2, 'Camille Martin (bis)'), { id: 'pas-un-id', displayName: 'X' }, null, 'x', user(6, 'Alex Petit')];
    expect(directoryPeople(users, ME)).toEqual([
      { id: id(6), name: 'Alex Petit', upn: '' },
      { id: id(2), name: 'Camille Martin', upn: 'camille.martin@example.com' },
      { id: id(1), name: 'Élodie Durand', upn: 'elodie.durand@example.com' },
    ]);
    for (const v of [null, undefined, 'x', {}]) expect(directoryPeople(v, ME)).toEqual([]);
  });
});

describe('directoryCatalog', () => {
  test('suit les pages de Graph, ne demande que le nom et l’adresse de connexion', async () => {
    const asked: string[] = [];
    const get = async <T>(path: string): Promise<T> => {
      asked.push(path);
      return (asked.length === 1
        ? { value: [user(2, 'Camille Martin', 'camille.martin@example.com')], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users?$select=id,displayName,userPrincipalName&$top=999&$skiptoken=abc' }
        : { value: [user(1, 'Alex Petit', 'alex.petit@example.com')] }) as T;
    };
    const list = await directoryCatalog(get, ME, NOW);
    expect(asked).toEqual(['/users?$select=id,displayName,userPrincipalName&$top=999', '/users?$select=id,displayName,userPrincipalName&$top=999&$skiptoken=abc']);
    expect(list).toEqual({ v: 1, at: NOW, people: [{ id: id(1), name: 'Alex Petit', upn: 'alex.petit@example.com' }, { id: id(2), name: 'Camille Martin', upn: 'camille.martin@example.com' }] });
  });
  test('plafonds : pas plus de pages ni de personnes que prévu, et c’est dit', async () => {
    let n = 0;
    const endless = async <T>(): Promise<T> => ({ value: [user(++n, `Personne ${n}`)], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users?$skiptoken=x' }) as T;
    const cut = await directoryCatalog(endless, ME, NOW);
    expect(n).toBe(DIRECTORY_PAGES);
    expect(cut.people).toHaveLength(DIRECTORY_PAGES); expect(cut.more).toBe(true);
    const big = async <T>(): Promise<T> => ({ value: Array.from({ length: DIRECTORY_MAX + 3 }, (_, i) => user(i + 1, `Personne ${i + 1}`)) }) as T;
    const full = await directoryCatalog(big, ME, NOW);
    expect(full.people).toHaveLength(DIRECTORY_MAX); expect(full.more).toBe(true);
  });
  test('un refus de Graph est levé : rien n’est écrit à la place de l’annuaire', async () => {
    await expect(directoryCatalog(async () => { throw new Error('Graph 403 sur /users'); }, ME, NOW)).rejects.toThrow(/403/);
  });
});

describe('réglage « directory »', () => {
  test('éteint par défaut ; allumé, le « login » demande User.ReadBasic.All ; réglage et portée protégés', () => {
    expect(defaultConfig.directory).toBe(false);
    expect(loginScope(defaultConfig)).not.toContain('User.ReadBasic.All');
    expect(loginScope({ ...defaultConfig, directory: true }).split(' ')).toContain('User.ReadBasic.All');
    expect(PROTECTED).toEqual(expect.arrayContaining(['modules.teams.directory', 'modules.teams.directoryScope']));
  });
});
