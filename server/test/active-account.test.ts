// Compte Claude connecté : mis en avant dans le bandeau de quota de la page.
import { describe, expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Config } from '../src/config.ts';
import { parseNewSessionAccounts } from '../src/modules.ts';
import { validate as validateConfig } from '../src/schema.ts';
import { activeAccountUuid, expectedAccount, markActiveAccount } from '../src/usage.ts';

describe('compte attendu par dossier (newSession.accounts)', () => {
  const env = { home: 'C:\\Users\\alex', localAppData: 'C:\\Users\\alex\\AppData\\Local' } as never;
  test('lu à plat, une règle par dossier ; entrées invalides ignorées sans éteindre les autres', () => {
    const raw = { newSession: { accounts: [
      { account: 'pro@example.com', folders: ['C:\\code\\travail\\', '~\\notes', 'relatif', 3] },
      { account: 'pas une adresse', folders: ['C:\\code\\x'] }, { account: "a'b@example.com", folders: ['C:\\code\\y'] }, { account: 'seul@example.com' }, 'x',
      { account: 'perso@example.com', folders: ['C:\\code\\jeu', 'c:\\CODE\\travail'] },
    ] } };
    expect(parseNewSessionAccounts(raw, env)).toEqual([
      { account: 'pro@example.com', folder: 'C:\\code\\travail' }, { account: 'pro@example.com', folder: 'C:\\Users\\alex\\notes' },
      { account: 'perso@example.com', folder: 'C:\\code\\jeu' },
    ]);
    for (const none of [null, {}, { newSession: {} }, { newSession: { accounts: 'x' } }]) expect(parseNewSessionAccounts(none, env)).toEqual([]);
  });
  test('le dossier et ce qu’il contient ; la règle la plus précise l’emporte ; casse et barres ignorées', () => {
    const rules = [{ account: 'pro@example.com', folder: 'C:\\code' }, { account: 'perso@example.com', folder: 'C:\\code\\jeu' }];
    expect(expectedAccount(rules, 'C:\\code')).toBe('pro@example.com');
    expect(expectedAccount(rules, 'c:/CODE/appli/src')).toBe('pro@example.com');
    expect(expectedAccount(rules, 'C:\\code\\jeu\\.claude\\worktrees\\x')).toBe('perso@example.com');
    expect(expectedAccount(rules, 'C:\\codex')).toBeNull();                       // un préfixe de nom n'est pas un dossier parent
    expect(expectedAccount(rules, 'D:\\ailleurs')).toBeNull();
    expect(expectedAccount([], 'C:\\code')).toBeNull();
  });
  test('worktree rangé hors de son dépôt : la règle du dépôt, si le chemin n’en suit aucune', () => {
    const rules = [{ account: 'pro@example.com', folder: 'C:\\code\\appli' }, { account: 'perso@example.com', folder: 'D:\\wt' }];
    expect(expectedAccount(rules, 'C:\\code\\appli-correctif', 'C:\\code\\appli')).toBe('pro@example.com');
    expect(expectedAccount(rules, 'D:\\wt\\appli-correctif', 'C:\\code\\appli')).toBe('perso@example.com');
  });
  test('le schéma admet la clé, et refuse une adresse qui n’en est pas une', () => {
    expect(validateConfig({ newSession: { accounts: [{ account: 'pro@example.com', folders: ['C:\\code\\appli'] }] } })).toEqual([]);
    expect(validateConfig({ newSession: { accounts: [{ account: 'pro', folders: [] }] } }).length).toBe(1);
    expect(validateConfig({ newSession: { accounts: [{ account: 'pro@example.com' }] } }).length).toBe(1);
  });
});

describe('compte connecté', () => {
  test('lu dans ~/.claude.json (à côté de ~/.claude), sinon dans le dossier de configuration', () => {
    const home = mkdtempSync(join(tmpdir(), 'sd-acct-')); const claude = join(home, '.claude'); mkdirSync(claude);
    const cfg = { claude } as Config;
    expect(activeAccountUuid(cfg)).toBeNull();
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'a-1', emailAddress: 'x@y' } }));
    expect(activeAccountUuid(cfg)).toBe('a-1');
    writeFileSync(join(claude, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'b-2' } }));
    expect(activeAccountUuid(cfg)).toBe('b-2');
  });
  test('seul le relevé du compte connecté est marqué ; inconnu ⇒ aucun', () => {
    const q = [{ uuid: 'a-1', alias: 'a' }, { uuid: 'b-2', alias: 'b' }];
    expect(markActiveAccount(q, 'b-2').map((x) => (x as { active: boolean }).active)).toEqual([false, true]);
    expect(markActiveAccount(q, null).map((x) => (x as { active: boolean }).active)).toEqual([false, false]);
  });
  test('compte connecté sans relevé (bascule par /login) : une ligne « pending » à son nom, sans chiffre', () => {
    const q = [{ uuid: 'a-1', alias: 'a', status: 'ok', weeklyPct: 99 }];
    const out = markActiveAccount(q, { uuid: 'c-3', email: 'new@example.com' }) as Record<string, unknown>[];
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ uuid: 'a-1', active: false, weeklyPct: 99 });
    expect(out[1]).toMatchObject({ uuid: 'c-3', alias: 'new@example.com', status: 'pending', weeklyPct: null, limits: [], active: true });
    expect(markActiveAccount(q, { uuid: 'a-1', email: 'a@example.com' })).toHaveLength(1);
  });
});
