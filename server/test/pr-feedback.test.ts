// Retours d'une pull request (pr-feedback.ts) : ce qui est gardé de `gh pr checks`, du journal d'un job en échec et
// des fils de revue, et la lecture d'ensemble avec un `gh` simulé. Aucun appel réel.
import { describe, expect, test } from 'vitest';
import { failedChecks, jobOfLink, logTail, LOG_WIDTH, MAX_BODY, MAX_LOGS, prParts, readPrFeedback, readReviews } from '../src/pr-feedback.ts';

const URL = 'https://github.com/acme/shop/pull/42';
const job = (run: number, id: number): string => `https://github.com/acme/shop/actions/runs/${run}/job/${id}`;

describe('prParts, jobOfLink', () => {
  test('une adresse de PR GitHub seulement', () => {
    expect(prParts(URL)).toEqual({ owner: 'acme', repo: 'shop', n: 42 });
    for (const u of ['', 'https://example.com/acme/shop/pull/42', `${URL}/files`, 'https://github.com/acme/shop/issues/42']) expect(prParts(u)).toBeNull();
  });
  test('le lien d’un check GitHub Actions nomme l’exécution et le job ; un autre outil : rien', () => {
    expect(jobOfLink(job(900, 7))).toEqual({ repo: 'acme/shop', run: '900', job: '7' });
    expect(jobOfLink('https://ci.example.com/build/12')).toBeNull();
    expect(jobOfLink(null)).toBeNull();
  });
});

describe('failedChecks', () => {
  test('garde les échecs, compte ceux qui tournent, ignore le reste', () => {
    const out = JSON.stringify([
      { name: 'tests', workflow: 'CI', bucket: 'fail', link: job(900, 7) },
      { name: 'garde', workflow: 'CI', bucket: 'pass', link: job(900, 8) },
      { name: 'deploy', workflow: 'Preview', bucket: 'pending', link: '' },
      { name: 'lint', workflow: '', bucket: 'fail', link: 'javascript:alert(1)' },
      { name: '', bucket: 'fail' },
    ]);
    expect(failedChecks(out)).toEqual({ failed: [{ name: 'tests', workflow: 'CI', link: job(900, 7) }, { name: 'lint', workflow: null, link: null }], pending: 1 });
  });
  test('un check rejoué : sa dernière ligne compte', () => {
    const out = JSON.stringify([{ name: 'tests', workflow: 'CI', bucket: 'fail', link: job(900, 7) }, { name: 'tests', workflow: 'CI', bucket: 'pass', link: job(901, 9) }]);
    expect(failedChecks(out)).toEqual({ failed: [], pending: 0 });
  });
  test('sortie illisible : null', () => {
    expect(failedChecks('no checks reported')).toBeNull();
    expect(failedChecks('{}')).toBeNull();
  });
});

describe('logTail', () => {
  test('retire le job, l’horodatage et les couleurs ; nomme l’étape quand elle change', () => {
    const out = ['tests\tRun npm test\t2026-01-05T10:00:00.1234567Z ##[group]Run npm test', 'tests\tRun npm test\t2026-01-05T10:00:01.0000000Z \u001b[31mFAIL\u001b[0m test/a.test.ts',
      'tests\tRun npm test\t2026-01-05T10:00:02.0000000Z ^[[36;1m  expected 1 to be 2^[[0m', 'tests\tPost\t2026-01-05T10:00:03.0000000Z done', ''].join('\n');
    expect(logTail(out)).toEqual(['── Run npm test', 'FAIL test/a.test.ts', '  expected 1 to be 2', '── Post', 'done']);
  });
  test('les dernières lignes seulement, chacune bornée', () => {
    const out = Array.from({ length: 30 }, (_, i) => `j\ts\t2026-01-05T10:00:00Z ligne ${i}`).join('\n') + `\nj\ts\t2026-01-05T10:00:00Z ${'x'.repeat(LOG_WIDTH + 50)}`;
    const t = logTail(out, 3);
    expect(t).toHaveLength(3);
    expect(t[0]).toBe('ligne 28');
    expect(t[2]!.length).toBe(LOG_WIDTH + 1);
  });
});

const gql = (pr: object): string => JSON.stringify({ data: { repository: { pullRequest: pr } } });
const thread = (more: object = {}) => ({ isResolved: false, isOutdated: false, path: 'src/cart.ts', line: 12, originalLine: 10,
  comments: { nodes: [{ author: { login: 'camille' }, body: 'Arrondi au centime ?', url: `${URL}#discussion_r1` }] }, ...more });

describe('readReviews', () => {
  test('fils non résolus seulement, avec leur fichier, leur ligne et leurs messages', () => {
    const r = readReviews(gql({ author: { login: 'alex' }, reviewDecision: 'CHANGES_REQUESTED', reviewThreads: { nodes: [thread(), thread({ isResolved: true, path: 'b.ts' }),
      thread({ path: 'c.ts', line: null, isOutdated: true, comments: { nodes: [{ author: null, body: 'x'.repeat(MAX_BODY + 9), url: 'http://example.com/x' }] } })] }, reviews: { nodes: [] } }))!;
    expect(r.decision).toBe('CHANGES_REQUESTED');
    expect(r.threads).toHaveLength(2);
    expect(r.threads[0]).toEqual({ path: 'src/cart.ts', line: 12, outdated: false, url: `${URL}#discussion_r1`, comments: [{ author: 'camille', body: 'Arrondi au centime ?' }] });
    expect(r.threads[1]).toMatchObject({ path: 'c.ts', line: 10, outdated: true, url: null });
    expect(r.threads[1]!.comments[0]!.author).toBe('?');
    expect(r.threads[1]!.comments[0]!.body.length).toBe(MAX_BODY + 1);
  });
  test('revues : une demande de modifications toujours ; un texte, sauf de l’auteur ou d’une approbation', () => {
    const r = readReviews(gql({ author: { login: 'alex' }, reviewDecision: null, reviewThreads: { nodes: [] }, reviews: { nodes: [
      { author: { login: 'camille' }, state: 'CHANGES_REQUESTED', body: '' }, { author: { login: 'camille' }, state: 'COMMENTED', body: 'Voir le cas vide.' },
      { author: { login: 'alex' }, state: 'COMMENTED', body: 'Corrigé.' }, { author: { login: 'sam' }, state: 'APPROVED', body: 'Parfait' }, { author: { login: 'sam' }, state: 'COMMENTED', body: '  ' }] } }))!;
    expect(r.reviews).toEqual([{ author: 'camille', state: 'CHANGES_REQUESTED', body: '' }, { author: 'camille', state: 'COMMENTED', body: 'Voir le cas vide.' }]);
    expect(r.decision).toBeNull();
  });
  test('réponse sans pull request, ou illisible : null', () => {
    expect(readReviews(JSON.stringify({ data: { repository: { pullRequest: null } } }))).toBeNull();
    expect(readReviews('gh: not logged in')).toBeNull();
  });
});

describe('readPrFeedback', () => {
  const checks = (n: number): string => JSON.stringify(Array.from({ length: n }, (_, i) => ({ name: `job${i}`, workflow: 'CI', bucket: 'fail', link: job(900, i) })));
  test('checks, journaux et revues réunis ; les arguments de gh ne portent que l’adresse tenue par le serveur', async () => {
    const calls: string[][] = [];
    const fb = (await readPrFeedback(URL, async (_c, a) => {
      calls.push(a);
      if (a[0] === 'pr') return { code: 1, out: checks(1) };
      if (a[0] === 'run') return { code: 0, out: 'job0\tTest\t2026-01-05T10:00:00Z boom' };
      return { code: 0, out: gql({ author: { login: 'alex' }, reviewDecision: 'REVIEW_REQUIRED', reviewThreads: { nodes: [thread()] }, reviews: { nodes: [] } }) };
    }))!;
    expect(fb).toMatchObject({ url: URL, pr: 42, pending: 0, decision: 'REVIEW_REQUIRED', errors: [] });
    expect(fb.checks).toEqual([{ name: 'job0', workflow: 'CI', link: job(900, 0), log: ['── Test', 'boom'] }]);
    expect(fb.threads).toHaveLength(1);
    expect(calls.find((a) => a[0] === 'pr')).toEqual(['pr', 'checks', URL, '--json', 'name,state,bucket,link,workflow']);
    expect(calls.find((a) => a[0] === 'run')).toEqual(['run', 'view', '900', '--repo', 'acme/shop', '--job', '0', '--log-failed']);
    expect(calls.find((a) => a[0] === 'api')!.slice(-6)).toEqual(['-f', 'o=acme', '-f', 'r=shop', '-F', 'n=42']);
  });
  test('au plus quelques journaux lus ; les autres échecs restent listés sans journal', async () => {
    let runs = 0;
    const fb = (await readPrFeedback(URL, async (_c, a) => (a[0] === 'pr' ? { code: 1, out: checks(MAX_LOGS + 2) } : a[0] === 'run' ? (runs++, { code: 0, out: 'j\ts\tx' }) : { code: 1, out: '' })))!;
    expect(runs).toBe(MAX_LOGS);
    expect(fb.checks).toHaveLength(MAX_LOGS + 2);
    expect(fb.checks.at(-1)!.log).toEqual([]);
    expect(fb.errors).toEqual(['reviews']);
  });
  test('aucun check sur la PR : pas une erreur ; sortie illisible : une erreur ; autre adresse : null', async () => {
    expect((await readPrFeedback(URL, async (_c, a) => (a[0] === 'pr' ? { code: 1, out: '' } : { code: 0, out: gql({ reviewThreads: { nodes: [] }, reviews: { nodes: [] } }) })))!.errors).toEqual([]);
    expect((await readPrFeedback(URL, async () => ({ code: 1, out: 'oups' })))!.errors).toEqual(['checks', 'reviews']);
    expect(await readPrFeedback('https://example.com/x/y/pull/1', async () => ({ code: 0, out: '' }))).toBeNull();
  });
});
