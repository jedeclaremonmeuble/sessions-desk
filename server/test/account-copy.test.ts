// Reprise sous un autre compte (src/account-copy.ts) : le dialogue de Claude Code lu à l'écran, la touche à taper, et
// la passe qui y répond seule. Comptes fictifs, à example.com.
import { describe, expect, test } from 'vitest';
import { AccountCopy, accountCopyStep, copyCandidates, FRESH_MS, READ_EVERY_MS, type CopySession } from '../src/account-copy.ts';

const SEP = '─'.repeat(100);
const confirm = (cursor: 'Continue' | 'Go Back', to = 'neuf@example.com'): string => [
  '● Réponse précédente de la session.', '', SEP,
  `  Copy this session to ${to}?`, '',
  '  Continuing this conversation in a new account shares its history, including the files that Claude read, with that',
  '  account.', '',
  `  ${cursor === 'Continue' ? '❯' : ' '} Continue`,
  `  ${cursor === 'Go Back' ? '❯' : ' '} Go Back`, '',
  '  Enter to confirm · Esc to cancel',
].join('\n');
const choose = (cursor: number, numbered = false): string => {
  const opts = ['Continue this session as neuf@example.com', "Continue, and don't ask again for ancien@example.com", 'Change login', 'Exit'];
  return [SEP, '  This session started under another account', '',
    '  Using        neuf@example.com', '  Started as   ancien@example.com', '',
    ...opts.flatMap((o, i) => [`  ${i === cursor ? '❯' : ' '} ${numbered ? `${i + 1}. ` : ''}${o}`, ...(i === 1 ? ["      You won't be asked again about sessions started as ancien@example.com."] : [])]), '',
    '  Enter to select · Esc to cancel'].join('\n');
};

describe('accountCopyStep — écran de confirmation', () => {
  test('curseur sur « Continue » : Entrée, avec le compte nommé', () => {
    expect(accountCopyStep(confirm('Continue'))).toEqual({ card: 'confirm', account: 'neuf@example.com', key: 'Enter' });
  });
  test('curseur sur « Go Back » : remonter d’abord', () => {
    expect(accountCopyStep(confirm('Go Back'))).toEqual({ card: 'confirm', account: 'neuf@example.com', key: 'Up' });
  });
  test('la copie vers l’application de bureau est un autre dialogue : rien', () => {
    expect(accountCopyStep(confirm('Continue', 'Claude Desktop'))).toBeNull();
  });
  test('sans l’avertissement du changement de compte : rien', () => {
    expect(accountCopyStep(confirm('Continue').replace(/Continuing this conversation in a new account/, 'Autre texte'))).toBeNull();
  });
  test('sans pied de dialogue (texte cité dans la conversation) : rien', () => {
    expect(accountCopyStep(confirm('Continue').replace('Enter to confirm · Esc to cancel', '❯ '))).toBeNull();
  });
});

describe('accountCopyStep — écran du choix', () => {
  test('curseur sur « Continue this session as » : Entrée', () => {
    expect(accountCopyStep(choose(0))).toEqual({ card: 'choose', account: 'neuf@example.com', key: 'Enter' });
  });
  test('curseur plus bas (« don’t ask again », « Change login ») : remonter', () => {
    expect(accountCopyStep(choose(1))?.key).toBe('Up');
    expect(accountCopyStep(choose(2))?.key).toBe('Up');
  });
  test('options numérotées : lues de même', () => {
    expect(accountCopyStep(choose(0, true))).toEqual({ card: 'choose', account: 'neuf@example.com', key: 'Enter' });
  });
  test('sans « Change login » : un écran qu’on ne sait pas lire, rien', () => {
    expect(accountCopyStep(choose(0).replace('Change login', 'Autre chose'))).toBeNull();
  });
  test('sans « Started as » : rien', () => {
    expect(accountCopyStep(choose(0).replace('Started as', 'Autre'))).toBeNull();
  });
  test('un autre dialogue, une invite vide : rien', () => {
    expect(accountCopyStep('  ❯ 1. Yes\n    2. No\n\n  Enter to confirm · Esc to cancel')).toBeNull();
    expect(accountCopyStep('❯ \n  ? for shortcuts')).toBeNull();
    expect(accountCopyStep(null)).toBeNull();
  });
});

const NOW = 1_800_000_000_000;
const sess = (pid: number, o: Partial<CopySession> = {}): CopySession => ({ pid, sessionId: `s-${pid}`, title: 'Essai', status: 'idle', startedAt: NOW - 10_000, ...o });

describe('copyCandidates', () => {
  test('sessions qui viennent de démarrer et sessions qui attendent ; ni anciennes au repos ni automates', () => {
    const got = copyCandidates([sess(1), sess(2, { startedAt: NOW - FRESH_MS - 1 }), sess(3, { startedAt: NOW - FRESH_MS - 1, status: 'waiting' }), sess(4, { headless: true })], NOW);
    expect(got.map((s) => s.pid)).toEqual([1, 3]);
  });
});

describe('AccountCopy — la passe', () => {
  function rig(screens: string[]) {
    const pressed: string[] = [], logs: Record<string, unknown>[] = [];
    let i = 0;
    const ac = new AccountCopy({
      read: async () => screens[Math.min(i, screens.length - 1)]!,
      press: async (_pid, key) => { pressed.push(key); i++; return true; },
      log: (o) => { logs.push(o); },
    });
    return { ac, pressed, logs };
  }
  test('du choix à la confirmation : une touche par passe, jusqu’à Entrée sur « Continue »', async () => {
    const { ac, pressed, logs } = rig([choose(1), choose(0), confirm('Continue'), '❯ \n  ? for shortcuts']);
    for (let k = 0; k < 5; k++) await ac.tick([sess(7)], NOW + k * 2000);
    expect(pressed).toEqual(['Up', 'Enter', 'Enter']);
    expect(logs.at(-1)).toMatchObject({ pid: 7, accountCopy: 'confirm', account: 'neuf@example.com', keys: ['#Enter'], code: 0 });
  });
  test('rien à l’écran : relue au plus toutes les READ_EVERY_MS, rien tapé', async () => {
    let reads = 0;
    const ac = new AccountCopy({ read: async () => { reads++; return '❯ '; }, press: async () => true, log: () => {} });
    await ac.tick([sess(7)], NOW); await ac.tick([sess(7)], NOW + 1000); await ac.tick([sess(7)], NOW + READ_EVERY_MS);
    expect(reads).toBe(2);
  });
});
